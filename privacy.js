import { createHash } from 'node:crypto'
import { normalized, splitText } from './extract.js'

// Tombstones keep old (session, turn) keys occupied on reimport. For duplicate
// text from another copy of a log, store digests instead of the forgotten value.
// Digests are matching keys, not encryption or a promise of forensic erasure.
const digest=s=>createHash('sha256').update(s).digest('hex')
const canonical=s=>normalized(s||'').replace(/[\s，,。!?！？；;：:“”"「」]/gu,'')
const archiveKey=t=>digest(JSON.stringify([t.question,t.reply,t.note]))
// A short name is not every word beginning with that name. Keep punctuation
// for boundary checks even though the duplicate key itself is canonical.
function matchesKey(value,key) {
  if (key.length>2) return canonical(value).includes(key)
  const text=normalized(value||'')
  for (let at=text.indexOf(key);at>=0;at=text.indexOf(key,at+1)) {
    const left=text.slice(0,at),right=text.slice(at+key.length)
    if (!/[\p{L}\p{N}]$/u.test(left) && !/^[\p{L}\p{N}]/u.test(right)) return true
    if (/(?:叫|称呼|喜欢|昵称|名字|代号|名为|是|为|外号|姓|偏好|称作|叫我|名叫)$/.test(left) &&
        /^(?:$|[^\p{L}\p{N}]|这个名字|本人|同学|先生|女士|老师)/u.test(right)) return true
    if (/^(?:是我的|这个名字|同学|先生|女士|老师)/.test(right)) return true
  }
  return false
}
const uniq=xs=>[...new Set(xs)]
const meaningful=x=>x.length>=2&&!/^(记忆|内容|所有|全部|之前|关于|回复|习惯|喜欢|我的|用户|记住|项目|这个|那个|信息|东西|自己|学习|以后|原文|问题|想法|答案|提示|记录|任务|助手|我是|这件事|这条)$/.test(x)
function keysFor(body,target='') {
  const clean=canonical(body)
  const shorter=clean.replace(/^(?:更正一下|我(?:以前|现在|一直|平时|个人|之前|最|非常|比较|很|也|的)?|是一个|是一名|是个|叫|是|喜欢|偏好|习惯|常用|在用|在学|正在学|爱好|请叫我|别叫我)+/u,'')
  const keys=[clean]
  if (shorter.length>=3 || shorter.length===2 && /(?:我叫|称呼我|叫我|名字|代号|喜欢|偏好)/.test(clean)) keys.push(shorter)
  const value=shorter.match(/(?:名字|称呼|代号|编号|颜色|色调|邮箱|职业|学校|身份|外号|电话|昵称|生日|住址|专业|兴趣|爱好|家乡|项目名|主题色|偏好|目标|工作单位|地址|格式)(?:是|改成|为|叫做?|改为|用|=)(.{2,60})$/u)?.[1]
  if (value && !/^(?:没有|不确定|未知|保密|没有了|以后再说|默认值)$/.test(value)) keys.push(value)
  if (target && !/^(?:记忆)?#?M\d+$/i.test(target)) keys.push(canonical(target))
  return uniq(keys.filter(meaningful))
}
const maskable=(mem,id)=>!mem.sql('SELECT 1 FROM rd_hidden WHERE turn_id=?').get(id)
  || !!mem.sql('SELECT 1 FROM rd_block_turns WHERE turn_id=?').get(id)

// A preview and the final action use exactly the same planner. Never traverse
// ordinary tag similarity: "likes blue" must not erase every unrelated preference.
export function impact(mem,workspace,id,target='') {
  const root=mem.fact(id,workspace)
  if (!root) throw new RangeError('未找到这条记忆')
  const facts=new Set([id]),turns=new Set(),projects=new Set()
  const keySet=new Set(root.speaker==='quarantine'?[]:keysFor(root.body,target))
  if (root.slot) {
    for (const f of mem.sql('SELECT id,body FROM rd_facts WHERE workspace=? AND project=? AND slot=?').all(workspace,root.project,root.slot)) {
      facts.add(f.id)
      for (const term of keysFor(f.body)) keySet.add(term)
    }
  }
  // Confirmed paraphrases are evidence of this same fact. Derive their
  // individual tombstones from source spans, never from an entire chat.
  const mentions=mem.sql(`SELECT t.question,m.start,m.length FROM rd_mentions m JOIN turns t ON t.id=m.turn_id
    WHERE m.fact_id=? AND m.start>=0 AND m.length>0`)
  for (const fact of facts) for (const r of mentions.iterate(fact)) {
    for (const key of keysFor(r.question.slice(r.start,r.start+r.length))) keySet.add(key)
  }
  const matches=value=>{
    for (const key of keySet) if (matchesKey(value,key)) return true
    return false
  }
  for (const item of mem.sql('SELECT * FROM rd_projects WHERE workspace=?').iterate(workspace)) {
    if (matches([item.name,item.aliases,item.goal,item.location].join(' '))) projects.add(item.name)
  }
  for (const f of mem.sql('SELECT id,body,project,tags,scenes,cue,topic FROM rd_facts WHERE workspace=?').iterate(workspace)) {
    if (matches(f.body)||matches(f.project)||matches(f.tags)||matches(f.scenes)||matches(f.cue)||matches(f.topic)) facts.add(f.id)
  }
  for (const t of mem.sql(`SELECT t.id,t.question,t.reply,t.note FROM turns t JOIN sessions s ON s.id=t.session
      WHERE s.workspace=?`).iterate(workspace)) {
    if (matches(t.question)||matches(t.reply)||matches(t.note)) turns.add(t.id)
  }
  const origins=mem.sql('SELECT turn_id FROM rd_origins WHERE fact_id=?')
  const derivatives=mem.sql(`SELECT f.id,f.speaker FROM rd_facts f JOIN rd_origins o ON f.id=o.fact_id
    WHERE o.turn_id=? AND f.workspace=?`)
  for (const fact of facts) for (const link of origins.all(fact)) turns.add(link.turn_id)
  // An inference or note produced from the suppressed turn is no longer safe,
  // even if it paraphrases the forgotten fact using completely different words.
  for (const turn of turns) for (const f of derivatives.all(turn,workspace)) {
    if (!['user','manual'].includes(f.speaker)) facts.add(f.id)
  }
  const prior=mem.sql(`SELECT DISTINCT b.id FROM rd_blocks b JOIN rd_block_facts bf ON bf.block_id=b.id
    WHERE bf.fact_id=? AND b.workspace=? AND b.mode='pause'`).all(id,workspace)
  for (const {id:b} of prior) {
    for (const row of mem.sql('SELECT turn_id FROM rd_block_turns WHERE block_id=?').all(b)) turns.add(row.turn_id)
    for (const row of mem.sql('SELECT fact_id FROM rd_block_facts WHERE block_id=?').all(b)) facts.add(row.fact_id)
    for (const row of mem.sql('SELECT project FROM rd_block_projects WHERE block_id=?').all(b)) projects.add(row.project)
  }
  const version=digest(JSON.stringify([workspace,id,[...facts],[...turns],[...projects],[...keySet],prior]))
  return {workspace,id,facts:[...facts],turns:[...turns],projects:[...projects],keys:[...keySet],prior,version}
}

export function counts(plan) {
  return {facts:plan.facts.length,turns:plan.turns.length,projects:plan.projects.length,version:plan.version}
}

function eraseTurn(mem,id) {
  mem.sql(`UPDATE sessions SET title='' WHERE id=(SELECT session FROM turns WHERE id=?)`).run(id)
  mem.sql('DELETE FROM vectors WHERE turn_id=?').run(id)
  mem.sql('DELETE FROM search_index WHERE rowid=?').run(id)
  mem.sql('DELETE FROM rd_user_index WHERE rowid=?').run(id)
  mem.sql('DELETE FROM rd_turn_projects WHERE turn_id=?').run(id)
  mem.sql('DELETE FROM rd_mentions WHERE turn_id=?').run(id)
  mem.sql('DELETE FROM rd_decisions WHERE turn_id=?').run(id)
  mem.sql(`UPDATE turns SET question='',reply='',note='',interrupted=1 WHERE id=?`).run(id)
}

function bindTurn(mem,block,turn,purge) {
  if (maskable(mem,turn)) mem.sql('INSERT OR IGNORE INTO rd_block_turns VALUES (?,?)').run(block,turn)
  mem.sql('INSERT OR IGNORE INTO rd_hidden VALUES (?)').run(turn)
  mem.sql("UPDATE rd_decisions SET lease='',lease_until=0 WHERE turn_id=?").run(turn)
  mem.sql('UPDATE rd_processed SET pending=NULL,batch=NULL,model_input=0 WHERE turn_id=?').run(turn)
  if (purge) eraseTurn(mem,turn)
}

export function suppress(mem,plan,purge=false) {
  const {workspace,id,keys,prior}=plan
  if (!purge && prior.length) return prior[0].id
  const block=mem.sql('INSERT INTO rd_blocks(workspace,created,mode,root) VALUES (?,?,?,?)')
    .run(workspace,mem.clock(),purge?'purge':'pause',purge?null:id).lastInsertRowid
  const rememberKey=mem.sql('INSERT OR IGNORE INTO rd_block_keys(block_id,digest,width) VALUES (?,?,?)')
  for (const key of keys) rememberKey.run(block,digest(key),key.length<=100?key.length:0)
  for (const turn of plan.turns) {
    const row=mem.sql('SELECT question,reply,note FROM turns WHERE id=?').get(turn)
    if (row && (row.question||row.reply||row.note)) rememberKey.run(block,archiveKey(row),-1)
    bindTurn(mem,block,turn,purge)
  }
  for (const fact of plan.facts) {
    if (purge) {
      mem.sql('DELETE FROM rd_fact_index WHERE rowid=?').run(fact)
      mem.sql('DELETE FROM rd_facts WHERE id=? AND workspace=?').run(fact,workspace)
    } else {
      mem.sql(`INSERT OR IGNORE INTO rd_block_facts(block_id,fact_id,was)
        SELECT ?,id,coalesce((SELECT was FROM rd_block_facts WHERE fact_id=? LIMIT 1),status)
        FROM rd_facts WHERE id=? AND workspace=?`).run(block,fact,fact,workspace)
      mem.sql("UPDATE rd_facts SET status='paused' WHERE id=? AND workspace=?").run(fact,workspace)
    }
  }
  for (const name of plan.projects) {
    if (purge) {
      for (const table of ['rd_focus','rd_block_projects','rd_turn_projects']) {
        mem.sql('DELETE FROM '+table+' WHERE workspace=? AND project=?').run(workspace,name)
      }
      mem.sql('DELETE FROM rd_projects WHERE workspace=? AND name=?').run(workspace,name)
    } else mem.sql('INSERT OR IGNORE INTO rd_block_projects VALUES (?,?,?)').run(block,workspace,name)
  }
  if (purge) for (const {id:old} of prior) {
    mem.sql(`INSERT OR IGNORE INTO rd_block_keys(block_id,digest,width)
      SELECT ?,digest,width FROM rd_block_keys WHERE block_id=?`).run(block,old)
    mem.sql('DELETE FROM rd_blocks WHERE id=?').run(old)
  }
  return block
}

export function resume(mem,workspace,id) {
  const blocks=mem.sql(`SELECT b.id FROM rd_blocks b JOIN rd_block_facts bf ON bf.block_id=b.id
    WHERE b.workspace=? AND b.mode='pause' AND bf.fact_id=?`).all(workspace,id)
  if (!blocks.length) throw new RangeError('没有可恢复的暂停记录')
  for (const {id:block} of blocks) {
    const facts=mem.sql('SELECT fact_id,was FROM rd_block_facts WHERE block_id=?').all(block)
    const turns=mem.sql('SELECT turn_id FROM rd_block_turns WHERE block_id=?').all(block)
    mem.sql('DELETE FROM rd_blocks WHERE id=?').run(block)
    for (const {turn_id} of turns) mem.sql(`DELETE FROM rd_hidden WHERE turn_id=?
      AND NOT EXISTS(SELECT 1 FROM rd_block_turns WHERE turn_id=?)`).run(turn_id,turn_id)
    for (const {fact_id,was} of facts) {
      mem.sql(`UPDATE rd_facts SET status=? WHERE id=? AND workspace=?
        AND NOT EXISTS(SELECT 1 FROM rd_block_facts WHERE fact_id=?)`).run(was,fact_id,workspace,fact_id)
      const f=mem.fact(fact_id,workspace)
      if (['suppression','quarantine'].includes(f?.speaker) && f.status!=='paused') {
        mem.sql('DELETE FROM rd_facts WHERE id=?').run(fact_id)
        continue
      }
      if (f?.status==='active' && f.slot) mem.settle(workspace,f.project,f.slot)
    }
  }
  return true
}

// Exact duplicate log copies and short remembered phrases are caught before
// any processing (including an opt-in model). An ordinary database has no blocks.
export function blocked(mem,workspace,values) {
  const keys=mem.sql(`SELECT k.digest,k.width,b.mode,b.id FROM rd_block_keys k JOIN rd_blocks b ON k.block_id=b.id
    WHERE b.workspace=? ORDER BY b.mode='purge' DESC`).all(workspace)
  if (!keys.length) return
  const strings=values.filter(Boolean).map(canonical).filter(Boolean)
  const hashes=new Set(strings.map(digest))
  const widths=new Map()
  for (const item of keys) {
    if (hashes.has(item.digest)) return item
    if (item.width<=0) continue
    if (!widths.has(item.width)) widths.set(item.width,new Map())
    const table=widths.get(item.width)
    if (!table.has(item.digest)) table.set(item.digest,item)
  }
  const originals=values.filter(Boolean)
  for (const [n,table] of widths) for (const s of strings) {
    for (let i=0;i<=s.length-n;i++) {
      const match=table.get(digest(s.slice(i,i+n)))
      if (match && (n>2||originals.some(v=>matchesKey(v,s.slice(i,i+n))))) return match
    }
  }
  return undefined
}

function quarantine(mem,row) {
  const label='重复内容待核对 · T'+row.id
  const id=mem.sql(`INSERT INTO rd_facts
    (workspace,project,kind,state,body,fingerprint,slot,speaker,score,status,created,updated,activated,tags,scenes,confidence,observations)
    VALUES (?,'','temporary','note',?,?,'','quarantine',0,'paused',?,?,?,'[]','[]',0,0)`)
    .run(row.workspace,label,label,row.time,row.time,row.time).lastInsertRowid
  const block=mem.sql("INSERT INTO rd_blocks(workspace,created,mode,root) VALUES (?,?,'pause',?)")
    .run(row.workspace,mem.clock(),id).lastInsertRowid
  mem.sql("INSERT INTO rd_block_facts(block_id,fact_id,was) VALUES (?,?,'retired')").run(block,id)
  mem.link(id,row.id,'suppression')
  bindTurn(mem,block,row.id,false)
}

export function blockImport(mem,row,historic=false) {
  // Only a byte-identical copy of an approved deletion in a historical import
  // can be cleared automatically. A substring must never destroy a new turn.
  if (!mem.sql('SELECT 1 FROM rd_blocks WHERE workspace=? LIMIT 1').get(row.workspace)) return false
  const duplicate=mem.sql(`SELECT b.id,b.mode FROM rd_block_keys k JOIN rd_blocks b ON b.id=k.block_id
    WHERE b.workspace=? AND k.width=-1 AND k.digest=? ORDER BY b.mode='purge' DESC LIMIT 1`)
    .get(row.workspace,archiveKey(row))
  if (duplicate && historic) {
    bindTurn(mem,duplicate.id,row.id,duplicate.mode==='purge')
    return true
  }
  const hit=blocked(mem,row.workspace,[row.question,row.reply,row.note,...splitText(row.question)])
  if (!hit && !duplicate) return false
  const match=hit||duplicate
  if (match.mode==='purge') quarantine(mem,row)
  else bindTurn(mem,match.id,row.id,false)
  return true
}
