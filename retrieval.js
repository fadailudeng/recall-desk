import { ftsTerms, excerpt, visibleTitle } from './store.js'
import { aboutMe, contentTerms, isCorrection, labels, redact, safe, slotOf, projectOf, banter, includesName } from './extract.js'
import { tokens } from './settings.js'
import { hydrate } from './memory.js'
import { historical, stage, untilLabel } from './lifetime.js'

export function userHits(mem, ws, query, exclude = '', limit = 30) {
  const words = ftsTerms(query).slice(0,90)
  if (!words.length) return []
  return mem.sql(`SELECT t.id FROM rd_user_index JOIN turns t ON t.id=rd_user_index.rowid
    JOIN sessions s ON s.id=t.session WHERE rd_user_index MATCH ? AND (? IS NULL OR s.workspace=?)
    AND s.id<>? AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
    ORDER BY bm25(rd_user_index),t.time DESC,t.id DESC LIMIT ?`)
    .all(words.join(' OR '),ws,ws,exclude,limit).map(r => r.id)
}

export function byWords(mem, ws, query, limit = 32, includeHistory=false) {
  const words = ftsTerms(contentTerms(query).join(' ')).slice(0,90)
  if (!words.length) return []
  return mem.sql(`SELECT f.* FROM rd_fact_index JOIN rd_facts f ON f.id=rd_fact_index.rowid
    WHERE rd_fact_index MATCH ? AND (? IS NULL OR f.workspace=?) AND ${includeHistory?
      "(f.status IN ('active','retired') OR (f.status='watch' AND (f.phase<>'' OR f.valid_until IS NOT NULL)))":
      "f.status='active'"}
    ORDER BY bm25(rd_fact_index),f.updated DESC LIMIT ?`).all(words.join(' OR '),ws,ws,limit).map(hydrate)
}

// Attach present-day context to an unmodified archive quote. In particular,
// the earliest symptom in a resolved chain must not look like a current task.
export function turnState(mem,id,now=mem.clock()) {
  const statuses=new Set()
  let inactive=false
  const decision=mem.sql("SELECT status FROM rd_decisions WHERE turn_id=? AND reason='event'").get(id)
  if (decision) {
    statuses.add('含待确认事件，不据此推断次数')
    inactive=decision.status==='uncertain'
  }
  const refs=mem.sql(`SELECT f.* FROM rd_origins o JOIN rd_facts f ON f.id=o.fact_id
    WHERE o.turn_id=? AND f.status<>'paused' AND
      (f.valid_until IS NOT NULL OR f.phase<>'' OR f.status='retired' OR f.guarded=2)`).all(id)
  for (const f of refs) {
    const latest=f.status==='retired' && f.slot && mem.sql(`SELECT * FROM rd_facts WHERE workspace=? AND project=?
      AND slot=? AND (status='active' OR status IN ('watch','retired') AND phase<>'')
      ORDER BY updated DESC,id DESC LIMIT 1`).get(f.workspace,f.project,f.slot)
    if (f.guarded===2 || historical(f,now) || latest && (historical(latest,now)||latest.status==='retired') ||
        f.status==='retired' && f.phase && !latest) inactive=true
    let label=stage(f,now)+(f.valid_until?' '+untilLabel(f.valid_until):'')
    if (latest && latest.id!==f.id && (latest.phase || latest.valid_until)) label+=' → '+stage(latest,now)
    statuses.add(label)
  }
  return {inactive,metadata:statuses.size?{status:[...statuses].join(' / ')}:{}}
}

export function rawTurn(mem, ws, id) {
  return mem.sql(`SELECT t.*,${visibleTitle},s.workspace,
    EXISTS(SELECT 1 FROM rd_framed WHERE turn_id=t.id) AS framed FROM turns t JOIN sessions s ON s.id=t.session
    WHERE t.id=? AND (? IS NULL OR s.workspace=?) AND t.id NOT IN (SELECT turn_id FROM rd_hidden)`).get(id,ws,ws)
}

export function turnId(mem, ws, session, turn) {
  return mem.sql(`SELECT t.id FROM turns t JOIN sessions s ON t.session=s.id
    WHERE t.session=? AND t.number=? AND (? IS NULL OR s.workspace=?) AND t.id NOT IN (SELECT turn_id FROM rd_hidden)`)
    .get(session,turn,ws,ws)?.id
}

const REASON = /因为|原因|由于|以便|所以|因此|考虑到|为了|避免|保留|需要|不支持|兼容|导致|否则|原因是|考虑|because|since|so that|reason/i
const correction = row => isCorrection(row.question) || /最终|最新决定|最后确认|最后选择/.test(row.question)
const SELF = /(?:^|[，,。！!：:\s])我(?:是|一直|以前|曾经|在|目前是|也是|还是|从事|擅长|用|会|喜欢|常用|正在|已经|做过|学过|的专业|的职业)(?!不|谁|什么|哪|怎么|否|想|要)/
const MAX_POOL = 220
const IDENTIFIER = /(?:编号|故障单|工单|单号|票号|ticket|编号为|编号是)[^。\n]{0,8}(?:[a-z]{1,20}[-_])?\d{2,}|\b[a-z]{1,20}[-_]\d{2,}\b/i
const namesFor=(mem,ws,project)=>project?[project,...(ws?mem.projects(ws,500).find(x=>x.name===project)?.aliases??[]:[])]:[]
const hasName=(text,names)=>names.some(n=>includesName(text.toLowerCase(),n))

function addQuery(map, word, weight) {
  if (!word) return
  map.set(word,Math.max(map.get(word) ?? 0,weight))
}

export function additionalQueries(query, project = '') {
  const plan = new Map()
  if (aboutMe(query)) {
    for (const term of ['我是一个','创作经历','我的专业','学习技能','职业身份','我在做','兴趣爱好']) addQuery(plan,term,70)
  }
  if (/项目|进展|进度|上次|继续|验收|完成|待办|下一步/.test(query)) {
    for (const term of ['完成 验收 测试','下一步 待办 卡在']) addQuery(plan,term,42)
  }
  if (/方案|最后|更正|改|之前|为什么|决定|原文|当时/.test(query)) {
    addQuery(plan,'更正 改为 改用 最终 确认 原因',35)
  }
  const slot = slotOf(query)
  if (slot) addQuery(plan,slot,90)
  if (project) addQuery(plan,project,105)
  return plan
}

function rankSources(mem, ws, query, exclude, alternatives, references, vectors, project, manual=[]) {
  const names=namesFor(mem,ws,project)
  const directQueries=manual.map(q=>q.trim().toLowerCase()).filter(x=>x.length>=2)
  const scores = new Map()
  const refs = new Set(references)
  const contribute = (hits,weight) => {
    hits.forEach((id,i) => {
      const prev = scores.get(id)
      if (!prev && scores.size >= MAX_POOL) return
      const value = weight * (12 / (12+i))
      scores.set(id, (prev == null ? value : Math.max(value,prev) + Math.min(prev,value)*0.10))
    })
  }
  contribute([...refs],175)
  // A bare "why did we change it?" matches a great deal of unrelated prose.
  // Keep literal user search available and only strip generic words from the
  // automatic query when a specific anchor is also independently searched.
  const cleaner=text=>text.replace(/为什么|怎么|当时|如何|什么|具体|这个|那个|这样|那样|后来|然后|之前|是否|有没有|给出|上次|项目|我们|详细|能不能|说说|你觉得|原因是/g,' ').trim()
  const initialQuery=project ? cleaner(query)||project : query
  contribute(userHits(mem,ws,initialQuery,exclude),124)
  contribute(mem.archive.keywords(ws,initialQuery,exclude,32),95)
  contribute(vectors,118)
  // The latest decision can have a low BM25 score in a long message.
  // Include recent exact project hits as a separate path in both indices.
  for (const name of names.slice(0,6)) {
    const words=ftsTerms(name).slice(0,12)
    if (!words.length) continue
    const hits=mem.sql(`SELECT t.id FROM search_index JOIN turns t ON search_index.rowid=t.id
      JOIN sessions s ON s.id=t.session WHERE search_index MATCH ? AND (? IS NULL OR s.workspace=?)
      AND s.id<>? AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
      ORDER BY t.time DESC,t.id DESC LIMIT 18`).all(words.join(' AND '),ws,ws,exclude)
    contribute(hits.map(h=>h.id),123)
  }
  for (const alt of directQueries) contribute(mem.archive.keywords(ws,alt,exclude,12),125)
  for (const [alt,weight] of alternatives) {
    const probe=project && !names.includes(alt) ? cleaner(alt) : alt
    if (!probe || probe===initialQuery || (project && probe===slotOf(probe) && !directQueries.includes(probe))) continue
    contribute(userHits(mem,ws,probe,exclude,12),weight)
    contribute(mem.archive.keywords(ws,probe,exclude,10),weight*0.78)
  }
  const profile = aboutMe(query)
  const keys = contentTerms(query)
  const pool = []
  for (const [id, score] of scores) {
    const row = rawTurn(mem,ws,id)
    if (!row) continue
    const self = !row.framed && SELF.test(row.question)
    const user = row.question.toLowerCase()
    const text = (user + ' ' + (row.interrupted?'':row.reply) + ' ' + row.note).toLowerCase()
    const weight = keys.reduce((s,t) => s + (user.includes(t) ? 2 : text.includes(t) ? 1 : 0),0)
    const named = hasName(text,names)
    const intentional = directQueries.some(q=>text.includes(q)||contentTerms(q).some(t=>t.length>=3&&text.includes(t)))
    const corrected = !row.framed && correction(row)
    const role = profile && self ? 70 : 0
    const onTopic = Boolean((!project && weight) || named || intentional || (profile && self) || refs.has(id) || vectors.includes(id))
    const priority = score + role + Math.min(60,weight*5) + (named?40:0) + (intentional?35:0) + (corrected && onTopic ? 35:0)
    pool.push({row,priority,onTopic,explicit:refs.has(id),corrected,intentional})
  }
  return pool.sort((a,b) => b.priority-a.priority || b.row.time-a.row.time || b.row.id-a.row.id)
}

// First protect independent evidence (esp. user statements and corrections),
// then spend remaining places on other high-scoring results.
// Without an explicit reservation one popular spelling can occupy all
// centers and displace the only evidence for another model-supplied clue.
// Only reserve literal user matches; relevance and scope have already run.
function branchHits(rows,queries) {
  if (queries.length<2) return []
  return queries.slice(0,4).map(q=>q.toLowerCase().split(/\s+/).filter(s=>s.length>1&&!/^[mt]\d+$/.test(s)))
    .filter(words=>words.length).map(words=>rows.find(x=>!x.row.framed &&
      words.every(w=>x.row.question.toLowerCase().includes(w)))).filter(Boolean)
}
function diverse(ranked, query, limit, queries=[]) {
  const chosen = new Map()
  function pick(entry) { if (entry && chosen.size < limit) chosen.set(entry.row.id, entry) }
  const strict = ranked.filter(x => x.onTopic)
  pick(strict[0] ?? ranked[0])
  if (aboutMe(query)) {
    for (const tag of ['身份','创作','学习','开发','偏好','项目']) {
      pick(strict.find(x => SELF.test(x.row.question) && labels(x.row.question).includes(tag)))
    }
  }
  pick(strict.filter(x=>x.corrected).sort((a,b)=>b.row.time-a.row.time)[0])
  for (const hit of branchHits(strict,queries)) pick(hit)
  pick(strict.find(x=>x.intentional))
  pick(strict.find(x=>IDENTIFIER.test(x.row.question+' '+x.row.reply)))
  for (const x of strict) pick(x)
  if (!chosen.size) for (const x of ranked) pick(x)
  return [...chosen.values()]
}

export function lookup(mem, {workspace,query,exclude='',vectors=[],limit=5,project='',expand=true}) {
  const alts = expand && mem.cfg.extraSearches ? additionalQueries(query,project) : new Map()
  const ranked = rankSources(mem,workspace,query,exclude,alts,[],vectors,project)
  return diverse(ranked, query, limit).map(x => x.row.id)
}

function hintsFor(row, seeds, project) {
  if (project) seeds.add(project)
  const slot = slotOf(row.question)
  if (slot) seeds.add(slot)
  // Never turn credential values into search terms or model prompts.
  for (const t of contentTerms(redact(row.question)).filter(t => /[a-z0-9]/i.test(t) && t.length >= 4 && t.length < 50).slice(0,3)) seeds.add(t)
}

function neighbors(mem,ws,row,radius) {
  return mem.sql(`SELECT t.*,${visibleTitle},s.workspace,
    EXISTS(SELECT 1 FROM rd_framed WHERE turn_id=t.id) AS framed FROM turns t JOIN sessions s ON s.id=t.session
    WHERE t.session=? AND t.number BETWEEN ? AND ? AND (? IS NULL OR s.workspace=?)
    AND t.id NOT IN (SELECT turn_id FROM rd_hidden) ORDER BY t.number`)
    .all(row.session,row.number-radius,row.number+radius,ws,ws)
}

function snippet(text, query, size, reason) {
  const value = redact(text)
  if (!safe(value.replaceAll('[已隐藏]','')) || value.includes('-----BEGIN')) return '[该片段仅供本地核查]'
  if (reason && value.length > size) {
    const hit = value.match(REASON)
    if (hit) return excerpt(value,hit[0],size)
  }
  return excerpt(value,query,size)
}

export function evidence(row, query, {compact=false,wide=false,reason=false,userOnly=false} = {}) {
  const user = snippet(row.question,query,compact ? 195 : 460,reason)
  const assistant = userOnly || row.interrupted ? '' : snippet(row.reply,query,compact ? 220 : 650,reason)
  const note = userOnly ? '' : snippet(row.note,query,compact ? 100 : 260,false)
  return {session:row.session,turn:row.number, time:row.time,
    ...(row.framed ? {context:'含引用、示例或玩笑，不应当作用户的事实。'} : {}),
    ...(wide ? {workspace:redact(row.workspace)} : {}),
    user, ...(assistant ? {assistant} : {}), ...(note ? {note} : {}),
    ...(row.interrupted ? {interrupted:true} : {}),
    ...(row.question.length > user.length || (!userOnly && ((!row.interrupted && row.reply.length > assistant.length) || row.note.length > note.length))
      ? {truncated:true} : {}) }
}

// Protocol shared by automatic follow-ups and recall_desk_trace. Search raw text
// even when a summary exists, expand only connected hits, and never throw away
// earlier candidates. Assessment is heuristic; the caller still evaluates evidence.
export function trace(mem, {workspace,query,exclude='',project='',facts=[],turns=[],queries=[],vectors=[],
  budget=mem.cfg.readingBudget,compact=false,automatic=false,userOnly=false}) {
  const ws = workspace
  const anchors = new Set(turns.slice(0,6))
  const seeds = new Set()
  const factRows = []
  for (const id of [...new Set(facts)].slice(0,6)) {
    const fact = mem.fact(id,ws)
    if (!fact || (automatic && historical(fact,mem.clock())) ||
        !['retired','active'].includes(fact.status) && !(fact.status==='watch' && historical(fact,mem.clock()))) continue
    factRows.push(fact)
    if (!project && fact.project && !aboutMe(query)) project = fact.project
    if (fact.slot) seeds.add(fact.slot)
    if (fact.project) seeds.add(fact.project)
    for (const src of mem.origins(id,3)) anchors.add(src.id)
    if (fact.slot && (fact.slot.startsWith('revision-') || /更正|原来|之前|为什么|理由|变化|纠结|当时|后来/.test(query))) {
      for (const older of mem.history(fact.id,ws,5).reverse()) {
        for (const src of older.origins.slice(0,2)) anchors.add(src.id)
      }
    }
  }
  for (const x of queries.slice(0,4)) if (x.trim()) seeds.add(x.trim().slice(0,180))
  const original = new Set([...anchors].slice(0,20))
  const names=namesFor(mem,ws,project)
  const initial = new Map([...seeds].map(q=>[q,97]))
  if (project) addQuery(initial,project,106)
  let ranked = rankSources(mem,ws,query,exclude,initial,original,vectors,project,queries)
  const pool = new Map()
  const searched = new Set([query,...initial.keys()])
  const needsReason = /原因|为什么|为何|理由|如何决定|why\b|reason/i.test(query)
  const needsId = /编号|单号|工单|票号|故障单|ticket|identifier/i.test(query)
  const topicTerms = contentTerms(query)
  const needsChange = /改|换|决定|后来|更正|最后|最终|最新|原来|之前/.test(query) || factRows.some(x=>x.status==='retired')
  let rounds = 0
  const seenCenters = new Map()
  const states=new Map()
  function state(id) {
    if (!states.has(id)) states.set(id,turnState(mem,id))
    return states.get(id)
  }
  function add(row,score,center) {
    if (!row) return
    const prev = pool.get(row.id)
    if (!prev || prev.score<score) pool.set(row.id,{row,score,center})
  }
  function scan(radius) {
    for (const x of diverse(ranked.filter(x=>x.onTopic || x.explicit),query,6,queries)) {
      if (!x.onTopic) continue
      if (automatic && (x.row.framed || banter(x.row.question)) && !/玩笑|梗|段子|笑话|示例|举例|引用|角色扮演/.test(query)) continue
      if (automatic && !x.explicit && !project && !aboutMe(query) && !topicTerms.length) continue
      const row = x.row
      if (automatic && state(row.id).inactive) continue
      seenCenters.set(row.id,row)
      add(row, x.priority + (original.has(row.id)?80:0),true)
      hintsFor(row,seeds,project)
    }
    for (const row of Array.from(seenCenters.values()).slice(0,10)) {
      const center = pool.get(row.id)
      for (const n of neighbors(mem,ws,row,radius)) {
        if (automatic && state(n.id).inactive) continue
        if (n.id===row.id || (automatic && (n.framed || banter(n.question)) && !/玩笑|梗|段子|笑话|示例|举例|引用|角色扮演/.test(query))) continue
        if (project) {
          const other=projectOf(n.question)
          if (other && !hasName(n.question,names)) continue
        }
        const distance = Math.abs(n.number-row.number)
        const text = n.question+' '+(n.interrupted ? '' : n.reply)
        const connected = correction(n) || REASON.test(text) || (needsId && IDENTIFIER.test(text)) ||
          (project && text.toLowerCase().includes(project.toLowerCase())) ||
          contentTerms(row.question).some(term=>text.toLowerCase().includes(term))
        if (!connected && (distance>1 || project && !/^(?:这个|所以|原因|另外|它|补充|后面|当时|由于|是的|确认|好的|同意|不对|好[。！!]|就是|嗯|最后|改了)/.test(n.question))) continue
        const score = Math.min(center.score,165) - distance*24 + (connected?30:0)
        add(n,score,false)
      }
    }
  }
  function missing(all=Array.from(pool.values(), x=>x.row)) {
    const lacks=[]
    if (!all.length) lacks.push('原始证据')
    if (needsReason && !all.some(r=>REASON.test(r.question+' '+(r.interrupted?'':r.reply)))) lacks.push('明确理由')
    if (needsId && !all.some(r=>IDENTIFIER.test(r.question+' '+(r.interrupted?'':r.reply)))) lacks.push('编号')
    if (needsChange && !all.some(correction)) lacks.push('变更依据')
    if (aboutMe(query)) for (const tag of ['身份','学习','创作']) {
      if (!all.some(r=>SELF.test(r.question) && labels(r.question).includes(tag))) lacks.push(tag+'线索')
    }
    return lacks
  }
  scan(1)
  const extra = mem.cfg.extraSearches
  // For detail questions, check for later corrections at least once even if
  // the original note looks complete.
  let stop = '达到补搜上限'
  for (let r=1;r<=extra;r++) {
    const gaps = missing()
    if (!gaps.length && (r>1 || !seenCenters.size)) { stop='已找到相关线索'; break }
    const n = pool.size
    const plan = additionalQueries(query,project)
    for (const seed of seeds) if (seed.length>=2) addQuery(plan,seed,108)
    if (needsReason) addQuery(plan,(project || [...seeds][0] || '') + ' 原因 因为 为了',74)
    if (r>1) for (const row of [...pool.values()].slice(0,6)) {
      const words=contentTerms(row.row.question).filter(t => !topicTerms.includes(t)).slice(0,4)
      if (words.length) addQuery(plan,words.join(' '),60)
    }
    const alts = new Map([...plan].filter(([word])=>!searched.has(word)).slice(0,10))
    for (const word of alts.keys()) searched.add(word)
    if (alts.size) {
      const more = rankSources(mem,ws,query,exclude,alts,[],vectors,project,queries)
      // A newly found item needs a link to a known subject; avoid generic
      // hits such as "because" in another project's discussion.
      const related = new Set([...seeds].flatMap(contentTerms))
      for (const item of more) {
        if (!item.onTopic && (!project || !projectOf(item.row.question) && [...seenCenters.values()].some(row=>row.session===item.row.session)) &&
            [...related].some(t=>item.row.question.toLowerCase().includes(t))) item.onTopic = true
      }
      ranked=more
    }
    rounds++
    scan(r+1)
    if (n === pool.size && !alts.size) { stop='没有新增证据'; break }
  }
  const sorted = [...pool.values()].sort((a,b)=>b.score-a.score || b.row.time-a.row.time)
  const preferred = [sorted.find(x=>original.has(x.row.id)),
    sorted.filter(x=>correction(x.row)).sort((a,b)=>b.row.time-a.row.time)[0],
    ...branchHits(sorted.filter(x=>x.center),queries),
    needsId && sorted.find(x=>IDENTIFIER.test(x.row.question+' '+(x.row.interrupted?'':x.row.reply))),
    needsReason && sorted.find(x=>REASON.test(x.row.question+' '+(x.row.interrupted?'':x.row.reply))), ...sorted]
  const selected = new Map()
  let used = 0
  for (const item of preferred) {
    if (!item || selected.has(item.row.id)) continue
    const packet = evidence(item.row,query,{compact,wide:ws===null,reason:needsReason,userOnly})
    Object.assign(packet,state(item.row.id).metadata)
    const price = tokens(JSON.stringify(packet)) + 2
    if (used + price > budget) {stop='阅读预算不足';continue}
    selected.set(item.row.id,packet)
    used+=price
    if (selected.size>=12) break
  }
  const gaps=missing([...selected.values()].map(p=>({question:p.user,reply:p.assistant??'',interrupted:p.interrupted})))
  if (!gaps.length && stop==='达到补搜上限') stop='已找到相关线索'
  return { rounds, stop, gaps, used, candidates:pool.size, ids:[...selected.keys()], evidence:[...selected.values()] }
}
