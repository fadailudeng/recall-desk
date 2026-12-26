import { extract, associations, labels, normalized, projectOf, safe, privateTurn, personalSlot, banter,
  forgetIntent, workspaceName, redact, authored, readOnlyTurn } from './extract.js'
import { confidence, eligible, observations, keepSlot, isReason } from './judgment.js'
import { DAY, activity, settings, tokens, GROUPS, STATES } from './settings.js'
import { ftsTerms } from './store.js'
import { migrate, familyKey } from './schema.js'
import { wordKey, meaningKey, topicKey, rememberMention, targetFor, exact, mentionStats, mentionedFacts, repeatedTurn } from './matching.js'
import { validity, deadline, historical, expired, stage, localMinute, PHASES } from './lifetime.js'
import { describeCard, judgments, levelOf, reconcile, setLevel, evidenceSource } from './curation.js'
import { blocked, blockImport, counts, impact, resume, suppress } from './privacy.js'
import { UNCERTAIN } from './events.js'
import { finishDecision, completeQueued, writeDecision } from './decisions.js'

const bool = value => value ? 1 : 0
const sharing = value => value===true || value===1 ? 1 : value===false || value===-1 ? -1 : 0
// -1 remains private even if the owner enables the automatic profile later.
// Explicitly shared summaries may cover other kinds, but never expose sources.
export function globalCandidate(f,cfg,now=Date.now()) {
  if (f.status!=='active'||historical(f,now)||f.guarded===2) return false
  if (f.shared===1) return true
  if (!cfg.globalProfile || f.shared!==0 || f.speaker!=='user' || f.project || f.confidence<90 ||
      !['core','skill'].includes(f.kind) || !['fact','preference','decision','plan','correction'].includes(f.state)) return false
  return safe(f.body) && !/(?:https?:\/\/|[a-z]:[\\/]|\\\\|\/(?:home|Users|root)\/|\S+@\S+\.\w+|\d{7,}|密码|密钥|身份证|手机号|电话|邮箱|住址|家庭地址|账号|账户|病历|银行卡|私密|保密|项目|工程目录)/i.test(f.body)
}
const uniq = values => [...new Set(values)]
const stamp = (time, now) => Number.isSafeInteger(time) && time > 0 ? time : now

export function hydrate(row) {
  return row && { ...row, tags: JSON.parse(row.tags), scenes: JSON.parse(row.scenes) }
}

function cleanList(list) {
  if (!Array.isArray(list) || list.some(x => typeof x !== 'string' || !safe(x) || x.length > 60)) {
    throw new TypeError('标签或别名格式不正确')
  }
  return uniq(list.map(x => x.trim()).filter(Boolean)).slice(0,24)
}

export function describe(row, cfg, now) {
  const live = activity(row, cfg, now)
  return { ...hydrate(row), level:levelOf(row,cfg,now),activity: Math.round(live * 10) / 10,
    sleeping: row.status === 'active' && !row.pinned && !historical(row,now) && live < 15,
    stage:stage(row,now),expired:expired(row,now),untilLocal:row.valid_until==null?'':localMinute(row.valid_until) }
}

export class Memory {
  constructor(archive, config = {}, clock = Date.now) {
    this.archive = archive
    this.db = archive.db
    this.clock = clock
    this.config = config
    this.statements = new Map()
    migrate(this.db)
    this.reload()
  }

  sql(text) {
    let stmt = this.statements.get(text)
    if (!stmt) {
      stmt = this.db.prepare(text)
      if (this.statements.size > 128) this.statements.clear()
      this.statements.set(text, stmt)
    }
    return stmt
  }

  get(key, fallback = null) {
    const row = this.sql('SELECT value FROM rd_meta WHERE key=?').get(key)
    return row ? JSON.parse(row.value) : fallback
  }

  set(key, value) {
    this.sql('INSERT OR REPLACE INTO rd_meta(key,value) VALUES (?,?)').run(key, JSON.stringify(value))
  }

  reload() {
    this.cfg = settings(this.config, this.get('settings'))
    return this.cfg
  }

  configure(changes) {
    const merged = settings(this.config, this.get('settings'), changes)
    this.set('settings', merged)
    this.cfg = merged
    return merged
  }

  projects(workspace, limit = 100) {
    return this.sql(`SELECT * FROM rd_projects p WHERE p.workspace=?
      AND NOT EXISTS(SELECT 1 FROM rd_block_projects b WHERE b.workspace=p.workspace AND b.project=p.name)
      ORDER BY updated DESC LIMIT ?`)
      .all(workspace, limit).map(row => ({ ...row, aliases: JSON.parse(row.aliases) }))
  }

  saveProject({ workspace, name, aliases = [], goal = '', location = '' }) {
    if (!workspace || typeof name !== 'string' || !name.trim() || name.length > 60 ||
      typeof goal !== 'string' || goal.length > 600 || typeof location !== 'string' || location.length > 500 ||
      !safe(name + ' ' + goal + ' ' + location)) throw new RangeError('请检查项目名称、目标和目录')
    aliases = cleanList(aliases)
    if (blocked(this,workspace,[name,...aliases,goal,location])) throw new RangeError('包含已暂停或删除的记忆，无法自动恢复。')
    const duplicates = this.projects(workspace, 10000).some(p => p.name !== name.trim() &&
      [p.name, ...p.aliases].some(a => [name.trim(), ...aliases].some(b => a.toLowerCase() === b.toLowerCase())))
    if (duplicates) throw new Error('项目名或别名已被占用')
    this.sql(`INSERT OR REPLACE INTO rd_projects(workspace,name,aliases,goal,location,updated)
      VALUES (?,?,?,?,?,?)`).run(workspace, name.trim(), JSON.stringify(aliases), goal.trim(), location.trim(), this.clock())
  }

  focus(workspace, session, at = this.clock()) {
    return this.sql(`SELECT project FROM rd_focus r WHERE session=? AND workspace=? AND updated<=?
      AND NOT EXISTS(SELECT 1 FROM rd_block_projects b WHERE b.workspace=r.workspace AND b.project=r.project)`)
      .get(session, workspace, at)?.project ?? ''
  }

  touchProject(workspace, session, project, time) {
    if (!project) return
    this.sql(`INSERT INTO rd_projects(workspace,name,updated) VALUES (?,?,?)
      ON CONFLICT(workspace,name) DO UPDATE SET updated=max(updated,excluded.updated)`).run(workspace, project, time)
    if (session) this.sql(`INSERT INTO rd_focus(session,workspace,project,updated) VALUES (?,?,?,?)
      ON CONFLICT(session) DO UPDATE SET project=excluded.project,updated=excluded.updated WHERE updated<=excluded.updated`)
      .run(session, workspace, project, time)
  }

  fact(id, workspace = null) {
    return this.sql('SELECT * FROM rd_facts WHERE id=? AND (? IS NULL OR workspace=?)').get(id, workspace, workspace)
  }

  sharedProfile(workspace) {
    const now=this.clock()
    const rows=this.sql(`SELECT * FROM rd_facts WHERE shared=1 AND status='active' AND workspace<>?
      AND phase<>'resolved' AND (valid_until IS NULL OR valid_until>?)
      ORDER BY pinned DESC,score DESC,updated DESC LIMIT 96`).all(workspace,now)
    if (this.cfg.globalProfile) {
      // Bound reads in a profile with years of activity. Preserve early and
      // recent direct statements across both identity and experience.
      for (const direction of ['DESC','ASC']) {
        const query=this.sql(`SELECT * FROM rd_facts INDEXED BY rd_personal WHERE status='active' AND shared=0
          AND project='' AND speaker='user' AND confidence>=90 AND kind=? AND workspace<>?
          AND phase<>'resolved' AND (valid_until IS NULL OR valid_until>?)
          ORDER BY updated ${direction} LIMIT 32`)
        for (const group of ['core','skill']) rows.push(...query.all(group,workspace,now))
      }
    }
    const localBlocks=rows.length && this.sql('SELECT 1 FROM rd_blocks WHERE workspace=? LIMIT 1').get(workspace)
    return [...new Map(rows.map(x=>[x.id,x])).values()].filter(f=>globalCandidate(f,this.cfg,now)
      && (!localBlocks || !blocked(this,workspace,[f.body,f.project])))
  }

  origins(id, limit = 5) {
    return this.sql(`SELECT t.id, t.session, t.number AS turn, t.time, o.speaker
      FROM rd_origins o JOIN turns t ON t.id=o.turn_id WHERE o.fact_id=?
      AND t.id NOT IN (SELECT turn_id FROM rd_hidden) ORDER BY t.time DESC,t.id DESC LIMIT ?`).all(id, limit)
  }

  indexFact(id, body, project, tags, scenes) {
    const {cue,topic}=this.sql('SELECT cue,topic FROM rd_facts WHERE id=?').get(id)
    this.sql(`UPDATE rd_facts SET family=?,word_key=?,topic_key=?,meaning_key=? WHERE id=?`)
      .run(familyKey(normalized(body)),wordKey(body),topicKey(topic),meaningKey(topic,cue),id)
    this.sql('DELETE FROM rd_tags WHERE fact_id=?').run(id)
    this.sql('DELETE FROM rd_fact_index WHERE rowid=?').run(id)
    const add = this.sql('INSERT OR IGNORE INTO rd_tags(fact_id,label) VALUES (?,?)')
    for (const tag of [...tags, ...scenes.map(x => '@' + x)]) add.run(id, tag)
    this.sql('INSERT INTO rd_fact_index(rowid,words) VALUES (?,?)')
      .run(id, ftsTerms([body, cue, project, ...tags, ...scenes].join(' ')).join(' '))
  }

  // A materialized statement can have several independent supporting turns. Re-reading
  // it never strengthens it. Repetition has to come from a distinct source session.
  add(input, source = {}) {
    const cfg = this.cfg
    const { workspace, session = '', id: turnId } = source
    const time = stamp(source.time, this.clock())
    const { speaker = 'manual', kind = 'core', state = 'fact' } = input
    const body = input.text.trim()
    if (!workspace || !body || body.length > 1200 || !safe(body) ||
      !Object.hasOwn(GROUPS, kind) || !Object.hasOwn(STATES, state)) throw new RangeError('记忆内容、分类或状态不正确')
    let score = input.score ?? 90
    if (!Number.isInteger(score) || score < 0 || score > 100) throw new RangeError('重要程度应在 0 至 100 之间')
    const manual = speaker === 'manual'
    if (!manual && !input.explicit && score < cfg.watchScore) return
    let project = input.project?.trim() || ''
    if (project.length > 60 || !safe(project)) throw new RangeError('无效的项目名')
    if (blocked(this,workspace,[body,project,input.cue,input.topic])) {
      if (manual) throw new RangeError('这项内容已暂停或删除。请检查已暂停的记忆。')
      return
    }
    const tags = cleanList(input.tags ?? labels(body))
    const scenes = cleanList(input.scenes ?? associations(tags, kind))
    const fingerprint = normalized(body) || body
    const validUntil=Object.hasOwn(input,'validUntil') ? input.validUntil :
      manual && Object.hasOwn(input,'until') ? deadline(input.until,time) : validity(body,state,input.until,time)
    const phase=input.phase||''
    if ((phase && !Object.hasOwn(PHASES,phase)) || (validUntil!=null && !Number.isSafeInteger(validUntil)))
      throw new RangeError('请检查问题进度或有效期')
    if (input.eventType===UNCERTAIN) return
    if (input.agent && !input.same && !input.replace && !input.reviewed) exact(this,workspace,input)
    if (input.agent && !reconcile(this,input,workspace)) return
    const slot = input.agent ? (input.slot||'') : keepSlot(kind,state,speaker,body,input.slot)
    if (personalSlot(slot) && (kind!=='project'||state==='correction')) project=''
    // A standalone correction can refer to one unambiguous known decision, but
    // must not silently change unrelated projects with the same property.
    if (!project && slot && state === 'correction') {
      const owners = this.sql(`SELECT DISTINCT project FROM rd_facts
        WHERE workspace=? AND slot=? AND status='active' AND updated<=? LIMIT 2`).all(workspace,slot,time)
      if (owners.length === 1) project = owners[0].project
    }
    if (!input.agent && !project && kind === 'project' && !personalSlot(slot)) project = workspaceName(workspace).slice(-60)
    const prior = input.same ? targetFor(this,workspace,input) : input.replace || input.separate ? null :
      this.sql(`SELECT * FROM rd_facts WHERE workspace=? AND project=? AND word_key=?
      AND status IN ('watch','active') AND (speaker=? OR (speaker='manual' AND ?='user'))
      AND guarded<>2 AND valid_until IS ? AND phase=? ORDER BY updated DESC LIMIT 1`)
        .get(workspace, project, wordKey(body), speaker, speaker,validUntil,phase)
    if (input.same && !prior) return
    this.touchProject(workspace, session, project, time)
    if (prior && (prior.status !== 'watch' || prior.expires > time)) {
      const newSession = turnId && !this.sql(`SELECT 1 FROM rd_origins o JOIN turns t ON o.turn_id=t.id
        WHERE o.fact_id=? AND t.session=? LIMIT 1`).get(prior.id, session)
      const bump = cfg.reinforce && newSession && speaker === 'user' && time >= prior.updated ? 1 : 0
      const samples=prior.observations+(newSession?1:0)
      score = Math.min(100, Math.max(prior.score + bump * 10, score))
      const promote = prior.status==='active' || eligible({...input,speaker},score,cfg,samples)
      this.sql(`UPDATE rd_facts SET score=?,updated=max(updated,?),activated=max(activated,?),boosts=boosts+?,
        status=?,expires=?,pinned=max(pinned,?),permanent=max(permanent,?),confidence=?,observations=? WHERE id=?`)
        .run(score,time,time,bump,promote ? 'active' : 'watch',promote ? null : time + cfg.watchDays*DAY,
          bool(input.pinned),bool(input.permanent),confidence(prior.speaker,prior.state,samples),samples,prior.id)
      this.link(prior.id, turnId, speaker)
      if (input.agent) input.outcome=3
      rememberMention(this,prior.id,source,input)
      if (input.agent) describeCard(this,prior.id,input)
      if (promote && prior.slot) this.settle(workspace,project,prior.slot)
      if (prior.state==='inferred') this.limitInference(prior.id,workspace,prior.slot)
      return prior.id
    }
    const active = eligible({...input,speaker},score,cfg,1)
    const expires = active ? null : time + cfg.watchDays * DAY
    if (expires && expires <= this.clock() && state!=='inferred') return
    const insert = this.sql(`INSERT INTO rd_facts
      (workspace,project,kind,state,body,fingerprint,slot,speaker,score,status,pinned,permanent,shared,
       created,updated,activated,expires,tags,scenes,confidence) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    const id = insert.run(workspace,project,kind,state,body,fingerprint,slot,speaker,score,active?'active':'watch',
      bool(input.pinned),bool(input.permanent),manual?sharing(input.shared):0,time,time,time,expires,JSON.stringify(tags),JSON.stringify(scenes),confidence(speaker,state)).lastInsertRowid
    this.link(id,turnId,speaker)
    if (input.agent) input.outcome=input.replace?2:1
    this.sql('UPDATE rd_facts SET valid_until=?,phase=?,guarded=? WHERE id=?').run(validUntil,phase,bool(input.guarded),id)
    rememberMention(this,id,source,input,true)
    if (input.agent) describeCard(this,id,input)
    else this.indexFact(id,body,project,tags,scenes)
    if (input.retireWatch || (!active && input.progress && input.replace)) this.retire(input.replace,id)
    if (active && slot) this.settle(workspace,project,slot)
    if (state==='inferred') this.limitInference(id,workspace,slot)
    return id
  }

  // Recompute only the one property that changed. Order by the source time,
  // so an older log imported later cannot undo a correction.
  settle(workspace,project,slot) {
    if (!slot) return
    const chain=this.sql(`SELECT id,status FROM rd_facts WHERE workspace=? AND project=? AND slot=?
      AND status IN ('active','retired') AND speaker IN ('manual','user')
      ORDER BY updated DESC,id DESC`).all(workspace,project,slot)
    const latest=chain.find(x=>x.status==='active')
    if (!latest) return
    for (let i=1;i<chain.length;i++) this.retire(chain[i].id,chain[i-1].id)
    this.sql(`UPDATE rd_facts SET status='retired',expires=NULL,replaced_by=?,pinned=0,shared=0
      WHERE workspace=? AND project=? AND slot=? AND status IN ('active','watch')
      AND speaker IN ('note','pattern')`).run(latest.id,workspace,project,slot)
  }

  limitInference(id,workspace,slot) {
    if (!slot) return
    const direct=this.sql(`SELECT id FROM rd_facts WHERE workspace=? AND slot=? AND status='active'
      AND speaker IN ('manual','user') ORDER BY updated DESC LIMIT 1`).get(workspace,slot)
    if (direct) this.retire(id,direct.id)
  }

  history(id,workspace,limit=12) {
    const fact=this.fact(id,workspace)
    if (!fact || fact.status==='paused') return []
    const rows=fact.slot?this.sql(`SELECT * FROM rd_facts WHERE workspace=? AND project=? AND slot=?
      AND (status IN ('active','retired') OR (status='watch' AND phase<>'')) AND speaker IN ('manual','user')
      ORDER BY updated DESC,id DESC LIMIT ?`).all(workspace,fact.project,fact.slot,limit).reverse():[fact]
    return rows.map(f=>({...f,origins:this.origins(f.id,4),reasons:this.reasons(f.id),...mentionStats(this,f.id)}))
  }

  reasons(id) {
    return this.sql(`SELECT t.question FROM rd_origins o JOIN turns t ON o.turn_id=t.id
      WHERE o.fact_id=? AND o.speaker='reason' AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
      ORDER BY t.time DESC LIMIT 2`).all(id).map(r=>r.question).filter(safe).map(x=>x.slice(0,400))
  }

  connectReason(row) {
    if (!isReason(row.question) || banter(row.question) || !safe(row.question)) return
    const previous=this.sql(`SELECT f.id FROM rd_origins o JOIN turns t ON t.id=o.turn_id
      JOIN rd_facts f ON f.id=o.fact_id WHERE t.session=? AND t.number=? AND f.workspace=?
      AND f.state IN ('plan','decision','correction','preference') AND f.status IN ('active','retired')
      AND f.speaker='user' AND t.id NOT IN (SELECT turn_id FROM rd_hidden) LIMIT 2`)
      .all(row.session,(row.number??row.turn)-1,row.workspace)
    if (previous.length===1) this.link(previous[0].id,row.id,'reason')
  }

  connectNext(row) {
    // A pending decision may only be materialized *after* its explanation.
    const next=this.sql(`SELECT t.id,t.session,t.number,t.question,s.workspace FROM turns t
      JOIN sessions s ON t.session=s.id WHERE t.session=? AND t.number=? AND s.workspace=?
      AND t.id NOT IN (SELECT turn_id FROM rd_hidden) AND t.id NOT IN (SELECT turn_id FROM rd_framed)`)
      .get(row.session,(row.number??row.turn)+1,row.workspace)
    if (next) this.connectReason(next)
  }

  framing(session,number,question) {
    const prior=number>1 && this.sql(`SELECT f.remaining FROM turns t JOIN rd_framed f ON t.id=f.turn_id
      WHERE t.session=? AND t.number=? AND t.id NOT IN (SELECT turn_id FROM rd_hidden)`).get(session,number-1)
    return authored(question,prior?.remaining??0)
  }

  link(id, turnId, speaker) {
    if (turnId) this.sql('INSERT OR IGNORE INTO rd_origins(fact_id,turn_id,speaker) VALUES (?,?,?)').run(id,turnId,speaker)
  }

  retire(id, successor) {
    this.sql("UPDATE rd_facts SET status='retired',expires=NULL,replaced_by=?,pinned=0,shared=0 WHERE id=?").run(successor,id)
  }

  previewRemoval(id, workspace) {
    return counts(impact(this,workspace,id))
  }

  forget(id,workspace,target='') {
    if (!this.fact(id,workspace)) return false
    suppress(this,impact(this,workspace,id,target))
    return true
  }

  resume(id,workspace) {
    return resume(this,workspace,id)
  }

  purge(id,workspace,version) {
    if (!version) throw new RangeError('请先预览删除范围')
    this.db.exec('PRAGMA secure_delete = ON')
    const result=this.archive.transaction(()=>{
      const plan=impact(this,workspace,id)
      if (plan.version!==version) throw new RangeError('记忆已发生变化，请重新检查删除范围')
      // FTS5 keeps old postings in segments unless secure-delete is enabled.
      for (const table of ['search_index','rd_user_index','rd_fact_index']) {
        this.db.exec(`INSERT INTO ${table}(${table},rank) VALUES ('secure-delete',1)`)
      }
      suppress(this,plan,true)
      return counts(plan)
    })
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch { /* A reader may still hold the WAL. */ }
    return result
  }

  forgetByText(workspace, target) {
    const id = target.match(/^(?:记忆)?#?M(\d+)$/i)
    if (id) return this.forget(Number(id[1]),workspace)
    const key = normalized(target).replace(/^(我之前说过的|关于|之前的)/, '').replace(/这条记忆$|的记忆$/, '')
    if (/^(?:我的?)?(?:姓名|名字|昵称|称呼|本名|真名)$/.test(key)) {
      const names=this.sql(`SELECT id FROM rd_facts WHERE workspace=? AND status='active'
        AND speaker IN ('user','manual') AND (slot='称呼' OR fingerprint LIKE '我叫%' OR fingerprint LIKE '我的名字%') LIMIT 2`).all(workspace)
      if (names.length===1) return this.forget(names[0].id,workspace)
      if (names.length) return false
    }
    if (key.length < 2 || !safe(key) || /^(?:以前|记忆|那个|之前|这个|刚才|刚刚|我说的|项目|自己|内容|这件事|现在|刚才的事|全部|所有|一切|东西|上一条|对话|上面|上次)$/.test(key)) return false
    const rows = this.sql(`SELECT id,slot,project,fingerprint FROM rd_facts WHERE workspace=?
      AND status IN ('active','watch') AND instr(fingerprint,?)>0
      ORDER BY speaker IN ('manual','user') DESC,updated DESC LIMIT 12`).all(workspace,key)
    if (!rows.length) {
      const aliases=mentionedFacts(this,workspace,key,true)
      if (aliases.length===1) return this.forget(aliases[0].id,workspace,key)
      if (aliases.length>1) return false
    }
    if (!rows.length) {
      const old=this.sql(`SELECT t.id,t.session,t.time FROM turns t JOIN sessions s ON t.session=s.id
        WHERE s.workspace=? AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
        AND (instr(lower(t.question),?)>0 OR instr(lower(t.reply),?)>0 OR instr(lower(t.note),?)>0) LIMIT 1`)
        .get(workspace,key,key,key)
      if (!old) return false
      // A pause can target raw text even when no summary ever existed. This
      // marker is only for managing the pause; resuming cannot assert a fact.
      const marker=this.sql(`INSERT INTO rd_facts
        (workspace,project,kind,state,body,fingerprint,slot,speaker,score,status,created,updated,activated,tags,scenes,confidence,observations)
        VALUES (?,'','temporary','note',?,?,'','suppression',0,'retired',?,?,?,'[]','[]',0,0)`)
        .run(workspace,key,key,old.time,old.time,old.time).lastInsertRowid
      this.link(marker,old.id,'suppression')
      return this.forget(marker,workspace,key)
    }
    const exact=rows.find(r=>r.fingerprint===key)
    if (exact) return this.forget(exact.id,workspace,key)
    if (rows.length>1 && key.length>=3 && rows.length<12 && !/^(?:以前的|刚才的|我之前|我的|你说过|之前的|我喜欢|我正在|我现在|我已经|刚才说的)$/.test(key)) {
      return this.forget(rows[0].id,workspace,key)
    }
    return rows.length>0 && rows.every(r=>r.id===rows[0].id || r.fingerprint===rows[0].fingerprint ||
      r.slot && r.slot===rows[0].slot && r.project===rows[0].project) && this.forget(rows[0].id,workspace,key)
  }

  // Only an explicit, live request may pause a shared entry at its source.
  // Historical commands and panel operations stay strictly workspace-scoped.
  // Resolve remote targets only in the exact set this workspace could receive.
  forgetVisible(workspace,target) {
    const number=target.match(/^(?:记忆)?#?M(\d+)$/i)
    if (number) {
      if (this.forgetByText(workspace,target)) return true
      const visible=this.sharedProfile(workspace)
      const hit=visible.find(x=>x.id===Number(number[1]))
      return !!hit && this.forget(hit.id,hit.workspace)
    }
    const key=normalized(target).replace(/^(我之前说过的|关于|之前的)/,'').replace(/这条记忆$|的记忆$/,'')
    if (key.length<2 || !safe(key) || /^(?:以前|记忆|那个|之前|这个|刚才|刚刚|我说的|项目|自己|内容|这件事|现在|刚才的事|全部|所有|一切|东西|上一条|对话|上面|上次|我是|我的|喜欢|我喜欢)$/.test(key)) return false
    // A previous assistant may have repeated the shared fact locally. Pause
    // that echo as well, without letting the echo mask the unique source.
    const hits=[...this.sharedProfile(workspace),...this.queued(workspace,'',true)].filter(f=>f.fingerprint.includes(key))
    const direct=this.sql(`SELECT 1 FROM rd_facts WHERE workspace=? AND status IN ('active','watch')
      AND instr(fingerprint,?)>0 LIMIT 1`).get(workspace,key)
    const local=this.forgetByText(workspace,target)
    if (hits.length!==1 || direct) return local
    const [f]=hits
    return (f.pending ? this.forgetByText(f.workspace,target) : this.forget(f.id,f.workspace,key)) || local
  }

  edit(id, workspace, patch) {
    const old = hydrate(this.fact(id,workspace))
    if (!old) throw new RangeError('未找到这条记忆')
    if (['paused','retired'].includes(old.status)) throw new RangeError('已暂停或失效的记录只供查阅')
    const body = (patch.text ?? old.body).trim()
    const project = (patch.project ?? old.project).trim()
    const changed = body !== old.body || project !== old.project
    const kind = patch.kind ?? old.kind
    const state = patch.state ?? old.state
    const score = patch.score ?? old.score
    if (!body || body.length > 1200 || !safe(body) || !safe(project) || project.length > 60 ||
      !Number.isInteger(score) || score < 0 || score > 100 || !Object.hasOwn(GROUPS,kind) || !Object.hasOwn(STATES,state)) {
      throw new RangeError('请检查记忆内容、项目、分类和分数')
    }
    if (blocked(this,workspace,[body,project])) throw new RangeError('这项内容已暂停或删除。')
    const tags = cleanList(patch.tags ?? (changed ? labels(body) : old.tags))
    const scenes = cleanList(patch.scenes ?? (changed ? associations(tags,kind) : old.scenes))
    if (blocked(this,workspace,[...tags,...scenes])) throw new RangeError('关联线索包含已暂停或删除的内容。')
    const pinned = bool(patch.pinned ?? old.pinned)
    const permanent = bool(patch.permanent ?? old.permanent)
    const shared = sharing(patch.shared ?? old.shared)
    const now = this.clock()
    const validUntil=patch.until===undefined ? old.valid_until : deadline(patch.until,now)
    const phase=patch.phase??old.phase
    if (typeof phase!=='string' || (phase && !Object.hasOwn(PHASES,phase))) throw new RangeError('未知的问题进度')
    const revised=validUntil!==old.valid_until || phase!==old.phase
    const promote = pinned || permanent || patch.keep || changed || (score >= this.cfg.persistentScore &&
      old.state!=='inferred' && (!old.curated || old.confidence>=this.cfg.confidenceFloor))
    const accepted=changed || (old.status==='watch' && promote)
    const slot=changed?keepSlot(kind,state,'manual',body):old.slot
    this.sql(`UPDATE rd_facts SET body=?,fingerprint=?,project=?,kind=?,state=?,score=?,tags=?,scenes=?,
      pinned=?,permanent=?,shared=?,speaker=?,slot=?,updated=?,activated=?,expires=?,status=?,confidence=? WHERE id=?`)
      .run(body,normalized(body),project,kind,state,score,JSON.stringify(tags),JSON.stringify(scenes),pinned,permanent,shared,
        accepted ? 'manual' : old.speaker, slot,accepted || revised ? now : old.updated,
        accepted || patch.wake ? now : old.activated,promote ? null : old.expires,promote ? 'active' : old.status,accepted?100:old.confidence,id)
    this.touchProject(workspace,'',project,now)
    this.sql('UPDATE rd_facts SET valid_until=?,phase=? WHERE id=?').run(validUntil,phase,id)
    if (changed) this.sql("UPDATE rd_facts SET cue='',topic='',curated=0,guarded=0 WHERE id=?").run(id)
    if (patch.level!==undefined && !setLevel(this,workspace,id,patch.level,true)) throw new RangeError('无法调整该记忆的层级')
    this.indexFact(id,body,project,tags,scenes)
    if (slot) this.settle(workspace,project,slot)
    return id
  }

  // A read requested by the user is a real activation, unlike routine injection.
  wake(ids, workspace) {
    const touch = this.sql(`UPDATE rd_facts SET activated=max(activated,?) WHERE id=? AND workspace=? AND status='active'
      AND phase<>'resolved' AND (valid_until IS NULL OR valid_until>?)`)
    const now=this.clock()
    for (const id of new Set(ids)) touch.run(now,id,workspace,now)
  }

  ingest(row, { historic = false, notes, projectCache, decisions } = {}) {
    const { id, question:raw, reply, interrupted, session, workspace } = row
    if (this.sql('SELECT 1 FROM rd_processed WHERE turn_id=?').get(id)) return
    const time = stamp(row.time, this.clock())
    const cfg = this.cfg
    const skip = privateTurn(raw)
    const target = forgetIntent(raw)
    const mark = this.sql('INSERT INTO rd_processed(turn_id,pending,batch,model_input) VALUES (?,?,?,?)')
    if (blockImport(this,row,historic)) {
      mark.run(id,null,null,0)
      return
    }
    if (skip || target) {
      if (target && cfg.automaticMemory) this.forgetByText(workspace,target)
      this.sql('INSERT OR IGNORE INTO rd_hidden VALUES (?)').run(id)
      mark.run(id,null,null,0)
      return
    }
    this.sql('INSERT INTO rd_user_index(rowid,words) VALUES (?,?)').run(id, ftsTerms(raw).join(' '))
    const {text:question,remaining}=this.framing(session,row.number??row.turn,raw)
    const framed=question!==raw
    if (framed) this.sql('INSERT OR REPLACE INTO rd_framed VALUES (?,?)').run(id,remaining)
    if (!historic && cfg.mode==='agent') {
      const pending=[]
      if (cfg.automaticMemory && !interrupted && decisions && readOnlyTurn(raw)) {
        // Keep the archive and a local receipt. A question supplies no
        // observation, useful-use credit, backfill, movement or review work.
        finishDecision(this,row,decisions,[],[],framed)
      } else if (cfg.automaticMemory && !interrupted && decisions) {
        const actions=decisions.saves??[]
        const uncertain=actions.some(x=>x.eventType===UNCERTAIN)
        if (!uncertain) judgments(this,workspace,decisions)
        const applied=[]
        const apply=(item,source)=>{
            if (!this.add(item,source)) return
            applied.push(item.outcome)
            if (item.fromTurn && this.sql("SELECT 1 FROM rd_decisions WHERE turn_id=? AND status='review'").get(source.id)) {
              writeDecision(this,source,{codes:[item.outcome],status:'written',via:'rescue'})
            }
        }
        if (!framed && !uncertain) this.connectReason(row)
        if (!framed && !actions.length && decisions.replyCode!==0 && decisions.toolCode!==0 && !decisions.invalidSave) {
          const repeated=repeatedTurn(this,workspace,question)
          if (repeated) apply(repeated,row)
        }
        for (const item of actions) {
          if (item.eventType===UNCERTAIN) continue
          if (item.fromTurn) {
            const source=evidenceSource(this,workspace,item.fromTurn)
            if (source && item.agent && !item.replace && source.question.includes(item.text) &&
                decisions.evidence?.has(source.id)) apply(item,source)
            continue
          }
          if (!item.agent || !question.includes(item.text) || item.score<cfg.watchScore) continue
          // A high-confidence decision has already been organized by the
          // conversation model. Give it a durable ID so even an immediate
          // follow-up can revise it. Lower-confidence ideas can wait.
          if (item.replace || item.same || item.asked || item.phase || item.validUntil!=null ||
              item.score>=cfg.instantScore || (cfg.background &&
              (item.score>=cfg.persistentScore || (cfg.recentClues && ['recent','skill'].includes(item.kind))) &&
              item.certainty>=cfg.confidenceFloor)) apply(item,row)
          else pending.push(item)
          if (item.project && !blocked(this,workspace,[item.project])) {
            this.touchProject(workspace,session,item.project,time)
            this.sql('INSERT OR REPLACE INTO rd_turn_projects VALUES (?,?,?)').run(id,workspace,item.project)
          }
        }
        finishDecision(this,row,decisions,applied,pending,framed)
      }
      mark.run(id,pending.length?JSON.stringify(pending):null,pending.length?workspace:null,0)
      if (cfg.automaticMemory) this.countBatch(workspace,raw,reply)
      return
    }
    if (!cfg.automaticMemory || !question.trim() || (historic && cfg.mode==='agent' && readOnlyTurn(raw))) {
      mark.run(id,null,null,0)
      return
    }
    const projects = projectCache?.get(workspace) ?? this.projects(workspace,300)
    projectCache?.set(workspace,projects)
    const named=projectOf(question,projects)
    const continuing=/(?:项目|工程|进度|部署|上次|继续|接着|实现|归档|打包|迭代|完[成工]|确定|验收|测试|更正|改用|改成|换成|下一步|补充|之前那个|那个方案|先用|数据库|端口|版本|目标|原来|改为|进展|脚本)/.test(question) || isReason(question)
    let project = named || (continuing ? this.focus(workspace,session,time) : '')
    const activeNotes = framed ? [] : notes ?? row.note?.split('\n\n').filter(Boolean) ?? []
    const facts = extract(question, { notes: activeNotes, project, projects })
    if (!project) project = facts.find(f => f.project)?.project || ''
    if (project && safe(project) && !banter(question)) {
      if (projectCache && !projects.some(p=>p.name===project)) projects.unshift({name:project,aliases:[]})
      this.touchProject(workspace,session,project,time)
      this.sql('INSERT OR REPLACE INTO rd_turn_projects(turn_id,workspace,project) VALUES (?,?,?)').run(id,workspace,project)
    }
    if (!framed) this.connectReason(row)
    facts.push(...observations(question,facts))
    if (!framed && !interrupted && project && reply && !banter(question)) {
      facts.push(...extract(reply,{fromAssistant:true, project, projects}).slice(0,2))
    }
    const pending = []
    for (const item of facts) {
      if (!item.explicit && item.score < cfg.watchScore) continue
      if (historic || item.explicit || item.state === 'correction' || item.score >= cfg.instantScore) {
        this.add(item,row)
      } else pending.push(item)
    }
    // Historical imports never initiate model calls. Even an opt-in cloud
    // organizer sees only *new* turns collected while that mode is enabled.
    const eligible = !framed && !historic && cfg.organizer !== 'rules' && question.length >= 8 && safe(question) && !banter(question)
    mark.run(id,pending.length ? JSON.stringify(pending) : null,
      pending.length || eligible ? workspace : null, eligible ? (cfg.organizer === 'ollama' ? 1 : 2) : 0)
    if (!historic) this.countBatch(workspace,question,reply)
  }

  countBatch(workspace,question,reply) {
    this.sql(`INSERT INTO rd_batches(workspace,turns,cost,last) VALUES (?,1,?,?)
        ON CONFLICT(workspace) DO UPDATE SET turns=turns+1,cost=cost+excluded.cost,last=excluded.last`)
        .run(workspace, tokens(question)+tokens(reply), this.clock())
  }

  record(row, notes = [], decisions) {
    this.reload()
    const target = forgetIntent(row.question)
    if (privateTurn(row.question)) return {archived:false}
    if (target) return this.archive.transaction(() => ({ forgotten: this.forgetVisible(row.workspace,target), archived:false }))
    if (!this.cfg.archiveText) return { archived:false }
    const note = notes.map(n => n.text ?? n).join('\n\n') || row.note || ''
    return this.archive.transaction(()=>{
      const added = this.archive.record({ ...row, note })
      if (!added) return { archived:false }
      const { id } = this.sql('SELECT id FROM turns WHERE session=? AND number=?').get(row.session,row.turn)
      this.ingest({ ...row,id,note },{ notes: notes.length ? notes : undefined,decisions })
      return { archived:true, id }
    })
  }

  // Incremental, restart-safe migration via a high-water mark. Chunks are
  // committed independently. v0.2 can still append while v0.3 is installed.
  sync(limit = 64) {
    this.reload()
    const cursor = this.get('cursor',0)
    const rows = this.sql(`SELECT t.*,s.workspace FROM turns t JOIN sessions s ON t.session=s.id
      WHERE t.id>? ORDER BY t.id LIMIT ?`).all(cursor,limit)
    if (rows.length) this.archive.transaction(() => {
      const projectCache=new Map()
      for (const row of rows) this.ingest(row,{historic:true,projectCache})
      this.set('cursor', Math.max(rows.at(-1).id,this.get('cursor',0)))
    })
    return rows.length
  }

  importAll() {
    let scanned = 0, n
    do { n = this.sync(100); scanned += n } while (n === 100)
    return scanned
  }

  expire() {
    const now = this.clock()
    const overdue = this.sql("SELECT id FROM rd_facts WHERE status='watch' AND valid_until IS NULL AND phase<>'resolved' AND expires<=? LIMIT 500").all(now)
    if (overdue.length) this.archive.transaction(() => {
      for (const {id} of overdue) {
        const row=this.fact(id)
        if (row?.status!=='watch' || row.expires>now || row.valid_until!=null || row.phase==='resolved') continue
        if (row.phase && row.slot) {
          // Keep the last stage and its links even after the suggestion
          // leaves the watch list. Do not resurrect an earlier open version.
          this.retire(id,null)
          continue
        }
        this.sql('DELETE FROM rd_fact_index WHERE rowid=?').run(id)
        this.sql("DELETE FROM rd_facts WHERE id=? AND status='watch' AND valid_until IS NULL AND phase<>'resolved' AND expires<=?").run(id,now)
      }
    })
    return overdue.length
  }

  due(force = false, only = null) {
    const cfg = this.cfg
    if (!cfg.automaticMemory || (!cfg.background && !force)) return
    return this.sql(`SELECT * FROM rd_batches b WHERE (? IS NULL OR b.workspace=?)
      AND (due OR ? OR turns>=? OR cost>=? OR last<=?)
      AND EXISTS(SELECT 1 FROM rd_processed WHERE batch=b.workspace)
      ORDER BY last LIMIT 1`).get(only,only,bool(force),cfg.everyTurns,cfg.everyTokens,this.clock()-cfg.idleMinutes*60000)
  }

  // A second chat may start seconds after a clear statement, before any
  // batch trigger fires. Project a bounded, read-only view of that queue.
  // Inferences, notes and below-threshold possibilities never enter it.
  queued(workspace,session,foreign=false) {
    const cfg=this.cfg
    if (!cfg.background||!cfg.automaticMemory||foreign&&!cfg.globalProfile) return []
    const rows=this.sql(`SELECT p.pending,p.batch,t.id,t.time,t.session,t.number FROM rd_processed p
      JOIN turns t ON t.id=p.turn_id WHERE p.batch${foreign?'<>' : '='}? AND p.pending IS NOT NULL
      AND t.session<>? AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
      ORDER BY p.turn_id DESC LIMIT 32`).all(workspace,session??'')
    const out=[]
    for (const row of rows) {
      for (const [i,item] of JSON.parse(row.pending).entries()) {
        if (item.speaker!=='user'||item.score<cfg.persistentScore||
          !['fact','preference','plan','decision','reported','verified'].includes(item.state)) continue
        if (item.agent && item.certainty<cfg.confidenceFloor) continue
        const project=item.project||''
        const slot=item.agent?(item.slot||''):keepSlot(item.kind,item.state,item.speaker,item.text)
        if (slot && this.sql(`SELECT 1 FROM rd_facts WHERE workspace=? AND project=? AND slot=?
          AND status='active' AND updated>=? LIMIT 1`).get(row.batch,project,slot,row.time)) continue
        const tags=labels(item.text)
        const fact={id:-(row.id*32+i+1),pending:row.id,workspace:row.batch,kind:item.kind,body:item.text,
          speaker:'user',slot,fingerprint:normalized(item.text),project,state:item.state,score:item.score,
          confidence:item.agent?item.certainty:confidence('user',item.state),pinned:0,permanent:0,boosts:0,shared:0,status:'active',
          depth:item.depth||0,topic:item.topic||'',cue:item.cue||'',curated:item.agent?1:0,
          valid_until:Object.hasOwn(item,'validUntil')?item.validUntil:validity(item.text,item.state,null,row.time),
          phase:item.phase||'',created:row.time,updated:row.time,activated:row.time,tags,scenes:associations(tags,item.kind)}
        if (historical(fact,this.clock())) continue
        if (foreign && (!globalCandidate(fact,cfg,this.clock()) || blocked(this,workspace,[fact.body]) ||
            this.sql('SELECT 1 FROM rd_facts WHERE workspace=? AND fingerprint=? AND shared=-1 LIMIT 1')
              .get(row.batch,fact.fingerprint))) continue
        out.push(fact)
      }
    }
    return out
  }

  flush(force = false, only = null, limit = 32) {
    this.reload()
    const batch = this.due(force, only)
    if (!batch) return { processed:0, model:[] }
    const workspace = batch.workspace
    return this.archive.transaction(() => {
      const rows = this.sql(`SELECT t.*,s.workspace,p.pending,p.model_input FROM rd_processed p
        JOIN turns t ON p.turn_id=t.id JOIN sessions s ON s.id=t.session
        WHERE p.batch=? ORDER BY t.id LIMIT ?`).all(workspace, limit)
      const model = []
      for (const row of rows) {
        if (!this.sql('SELECT 1 FROM rd_hidden WHERE turn_id=?').get(row.id)) {
          const pending=JSON.parse(row.pending || '[]')
          const written=[]
          for (const item of pending) if (this.add(item,row) && item.agent) written.push(item.outcome)
          if (pending.some(x=>x.agent)) completeQueued(this,row,written)
          if (pending.some(f=>f.speaker==='user' && ['plan','decision','correction','preference'].includes(f.state))) this.connectNext(row)
          if ((row.model_input === 1 && this.cfg.organizer === 'ollama') ||
            (row.model_input === 2 && this.cfg.organizer === 'deepseek')) {
            model.push({ id:row.id, session:row.session, workspace,time:row.time,question:redact(row.question).slice(0,900) })
          }
        }
        this.sql('UPDATE rd_processed SET pending=NULL,batch=NULL,model_input=0 WHERE turn_id=?').run(row.id)
      }
      if (this.sql('SELECT 1 FROM rd_processed WHERE batch=?').get(workspace)) {
        this.sql('UPDATE rd_batches SET due=1 WHERE workspace=?').run(workspace)
      } else {
        this.sql('DELETE FROM rd_batches WHERE workspace=?').run(workspace)
      }
      return { processed: rows.length, model, workspace }
    })
  }

  // Explicitly accepted references can activate a dormant fact. Historical
  // and unconfirmed statements are never presented as active facts.
  references(workspace, session, turn) {
    return this.sql(`SELECT f.id,f.status,f.valid_until,f.phase FROM rd_facts f JOIN rd_origins o ON o.fact_id=f.id
      JOIN turns t ON o.turn_id=t.id WHERE f.workspace=? AND t.session=? AND t.number=?`).all(workspace,session,turn)
  }
}
