import { eventContribution, RETELL, OCCURRENCE, UNCERTAIN } from './events.js'
import { createHash } from 'node:crypto'
import { normalized, contentTerms, safe, banter, noRecall } from './extract.js'
import { ftsTerms } from './store.js'
import { expired, phaseLabel, untilLabel, datedText } from './lifetime.js'

// Equality keys are local lookup aids. They are neither identifiers for a
// human nor a claim that two different sentences have the same meaning.
const digest=s=>createHash('sha256').update(s).digest('hex')
const normalize=s=>normalized(s||'').replace(/\s+/gu,' ').trim()
export const wordKey=text=>digest(normalize(text))
export const topicKey=topic=>topic?digest(normalize(topic)):''
export function meaningKey(topic,cue) {
  const label=normalize(topic), brief=normalize(cue)
  if (label.length<2 || brief.length<6 || label===brief) return ''
  return digest(label+'\0'+brief)
}

export function rememberMention(mem,id,source,item,first=false) {
  if (!source.id || item.speaker!=='user') return
  const text=source.question||''
  const start=text.indexOf(item.text)
  if (item.eventType===UNCERTAIN) return
  const increment=eventContribution(item,first)
  // Keep locations, not another copy of the raw sentence.
  mem.sql(`INSERT OR IGNORE INTO rd_mentions(fact_id,turn_id,word_key,start,length,occurrence,event_type)
    VALUES (?,?,?,?,?,?,?)`).run(id,source.id,wordKey(item.text),start,start<0?0:item.text.length,increment,item.eventType??null)
}

export function mentionStats(mem,id) {
  return mem.sql(`SELECT count(DISTINCT o.turn_id) mentions,coalesce(sum(m.occurrence),0) occurrences
    FROM rd_origins o LEFT JOIN rd_mentions m ON m.fact_id=o.fact_id AND m.turn_id=o.turn_id
    WHERE o.fact_id=? AND o.speaker='user' AND o.turn_id NOT IN (SELECT turn_id FROM rd_hidden)`).get(id)
}

// Count one mention per user turn even if several versions share evidence.
// A proposed fix and a verified fix are stages, not fresh incidents.
export function issueStats(mem,f) {
  if (!f.slot || !f.phase || f.status==='paused') return mentionStats(mem,f.id)
  return mem.sql(`SELECT count(*) mentions,coalesce(sum(occurred),0) occurrences FROM (
    SELECT o.turn_id,max(coalesce(m.occurrence,0)) occurred FROM rd_facts r
    JOIN rd_origins o ON o.fact_id=r.id
    LEFT JOIN rd_mentions m ON m.fact_id=r.id AND m.turn_id=o.turn_id
    WHERE r.workspace=? AND r.project=? AND r.slot=? AND r.status IN ('active','retired','watch')
      AND o.speaker='user' AND o.turn_id NOT IN (SELECT turn_id FROM rd_hidden)
    GROUP BY o.turn_id)`).get(f.workspace,f.project,f.slot)
}

export function mentionList(mem,id,limit=12) {
  return mem.sql(`SELECT t.id,t.time,t.number AS turn,m.start,m.length,m.occurrence,m.event_type,t.question
    FROM rd_mentions m JOIN turns t ON t.id=m.turn_id WHERE m.fact_id=?
    AND t.id NOT IN (SELECT turn_id FROM rd_hidden) ORDER BY t.time DESC,t.id DESC LIMIT ?`)
    .all(id,limit).reverse().map(r=>({source:'T'+r.id,time:r.time,turn:r.turn,occurrence:!!r.occurrence,
      eventType:r.event_type,eventCount:r.occurrence,
      quote:r.start>=0 && r.length>0 ? r.question.slice(r.start,r.start+r.length):''}))
}

// Resolve a quoted paraphrase back to its canonical record. The offsets are
// JS UTF-16 indices, so verify the span here, including any leading emoji.
export function mentionedFacts(mem,ws,phrase,partial=false) {
  const needle=normalize(phrase)
  if (!needle || !ws) return []
  const found=new Map()
  const rows=mem.sql(`SELECT f.id,f.slot,f.project,f.fingerprint,m.start,m.length,t.question
    FROM rd_mentions m JOIN turns t ON t.id=m.turn_id JOIN rd_facts f ON f.id=m.fact_id
    WHERE f.workspace=? AND f.status IN ('active','watch') AND m.start>=0 AND m.length>0
    AND t.id NOT IN (SELECT turn_id FROM rd_hidden) AND ${partial?'instr(lower(t.question),?)>0':'m.word_key=?'}
    ORDER BY f.updated DESC`).iterate(ws,partial?needle:wordKey(phrase))
  for (const row of rows) {
    const quote=normalize(row.question.slice(row.start,row.start+row.length))
    if (partial?quote.includes(needle):quote===needle) found.set(row.id,row)
    if (found.size===12) break
  }
  return [...found.values()].map(({id,slot,project,fingerprint})=>({id,slot,project,fingerprint}))
}

const usable=(f,ws,project,now)=>f && f.guarded!==2 && f.workspace===ws && f.project===project && f.speaker==='user' &&
  (f.status==='active'||f.status==='watch' && (f.expires>now || f.phase==='resolved')) && !expired(f,now)
const samePeriod=(f,x)=>(f.valid_until??null)===(x.validUntil??null)
const samePhase=(f,x)=>(f.phase||'')===(x.phase||'')
const compatible=(f,x)=>samePeriod(f,x) && samePhase(f,x)
const changing=(f,x)=>!!x.phase && x.phase!==f.phase &&
  (f.phase!=='resolved' || x.phase==='reopened' || x.phase==='open')

// Force a recheck at commit. No cross-workspace writes, hidden targets,
// out-of-order updates or stale cached revisions.
export function targetFor(mem,ws,item,at=mem.clock()) {
  const f=mem.fact(item.same,ws)
  return usable(f,ws,item.project,at) && f.updated===item.revision && compatible(f,item) ? f : null
}

export function relate(mem,ws,x,old,revise=false) {
  if (!old || x.speaker!=='user' || x.fromTurn || old.workspace!==ws || old.speaker!=='user' ||
      (x.project && old.project!==x.project) || !usable(old,ws,old.project,mem.clock())) return false
  if (x.eventType===UNCERTAIN) return false
  // A legacy initial-state flag alone cannot roll a plan back. An explicit
  // event relationship or a deliberate change of state takes precedence.
  const legacyOpen=x.eventType===undefined && x.phase==='open' && ['planned','working'].includes(old.phase)
  if (!revise && (x.eventType===RETELL || legacyOpen)) x.phase=old.phase||''
  if (!revise && old.phase==='resolved' && !x.phase && x.eventType===OCCURRENCE) x.phase='reopened'
  if (revise || changing(old,x)) {
    const progress=changing(old,x)
    if (old.pinned || old.permanent || (old.status!=='active' && !progress) ||
        x.certainty<mem.cfg.confidenceFloor || x.score<(progress?mem.cfg.watchScore:mem.cfg.persistentScore)) return false
    if (old.phase==='resolved' && !['reopened','open'].includes(x.phase)) return false
    if (old.phase==='resolved' && x.phase==='open') x.phase='reopened'
    x.replace=old.id
    x.same=0
    // Progress updates inherit the issue's importance. A low-scored
    // proposal on a watch item stays on watch, without losing its history.
    if (progress) {
      x.score=Math.max(old.score,x.score)
      if (!x.explicitUntil && x.validUntil==null && x.phase!=='resolved') x.validUntil=old.valid_until
      x.progress=true
    }
    x.kind=old.kind
    x.state='correction'
  } else {
    if ((old.phase==='resolved' && x.phase!=='resolved') || (x.phase && !samePhase(old,x)) ||
        (x.validUntil!=null && !samePeriod(old,x))) return false
    x.same=old.id
    x.phase=old.phase||''
    x.validUntil=old.valid_until
  }
  x.project=old.project
  x.topic=old.topic||x.topic
  x.revision=old.updated
  return true
}

// Count a verbatim full-turn repetition only if exactly one accepted,
// timeless user statement already has this exact source. Never infer a phase.
export function repeatedTurn(mem,ws,text) {
  if (mem.cfg.toolAccess==='off' || !mem.cfg.reinforce || text.length<6 || text.length>900 ||
      !safe(text) || banter(text) || noRecall(text) || /[?？“”「」"‘’\n]/.test(text)) return
  const match=mem.sql(`SELECT DISTINCT f.* FROM rd_mentions m JOIN rd_facts f ON f.id=m.fact_id
    JOIN turns t ON t.id=m.turn_id WHERE m.word_key=? AND f.workspace=? AND f.project='' AND f.curated=1
    AND f.valid_until IS NULL AND f.phase<>'resolved' AND f.status IN ('active','watch') AND f.speaker='user'
    AND f.confidence>=? AND f.guarded<>2 AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
    AND trim(t.question)=? AND m.start>=0 AND m.length=? LIMIT 2`)
    .all(wordKey(text),ws,mem.cfg.confidenceFloor,text.trim(),text.trim().length)
  if (match.length!==1) return
  const [old]=match
  if (!usable(old,ws,'',mem.clock())) return
  return {agent:true,text:text.trim(),same:old.id,revision:old.updated,kind:old.kind,state:old.state,project:'',
    score:old.score,certainty:old.confidence,topic:old.topic,cue:old.cue,phase:old.phase,depth:old.depth,
    speaker:'user',newEvent:false,validUntil:null}
}

// A stable, independently supplied model topic AND matching specific brief
// provide a second equality key. Topic overlap alone is never repetition.
export function exact(mem,ws,x) {
  if (x.replace||x.same||x.separate||x.speaker!=='user'||x.fromTurn) return
  const now=mem.clock(),p=x.project||'',word=wordKey(x.text)
  const ok=f=>usable(f,ws,p,now) && compatible(f,x)
  let found=mem.sql(`SELECT * FROM rd_facts WHERE workspace=? AND project=? AND word_key=?
    AND status IN ('active','watch') ORDER BY updated DESC LIMIT 12`).all(ws,p,word).find(ok)
  if (!found) found=mem.sql(`SELECT f.* FROM rd_mentions m JOIN rd_facts f ON f.id=m.fact_id
    WHERE m.word_key=? AND f.workspace=? AND f.project=? AND m.turn_id NOT IN (SELECT turn_id FROM rd_hidden)
    ORDER BY f.updated DESC LIMIT 12`).all(word,ws,p).find(ok)
  if (found) return relate(mem,ws,x,found)?'exact':undefined
  const key=meaningKey(x.topic,x.cue)
  if (key && !x.guarded) {
    const numbers=s=>[...s.matchAll(/\d+(?:\.\d+)*|[一二三四五六七八九十百千万两]+(?=个|次|年|月|日|号|时|天|周|分钟|小时)/g)].map(a=>a[0]).join(',')
    const records=mem.sql(`SELECT * FROM rd_facts WHERE workspace=? AND project=? AND meaning_key=?
      AND status IN ('active','watch') AND kind=? LIMIT 12`).all(ws,p,key,x.kind)
      .filter(f=>ok(f) && !f.guarded && f.cue && normalize(f.cue)===normalize(x.cue) &&
        numbers(f.body)===numbers(x.text) && normalize(f.topic)===normalize(x.topic))
    if (records.length===1 && relate(mem,ws,x,records[0])) return 'summary'
  }
}

// Return candidates to the same DSH conversation model, not to a second
// language model. A FTS, vector or tag hit alone is never permission to merge.
export function similar(mem,ws,x,vectors=[]) {
  const now=mem.clock(),p=x.project||''
  const bag=new Map()
  const content=[x.topic,x.cue,x.text].filter(Boolean).join(' ')
  // Overlapping pairs in a shared self-report prefix ("我正", "正在",
  // "在学") are not three independent clues about the subject. Keep exact
  // topic and vector routes intact for genuinely different descriptions.
  const subject=content.replace(/(?:我|我们)?(?:目前|最近|平时|一直|已经|刚刚|现在)?(?:正在学习|正在练习|正在使用|正在做|正在写|在学习|在练习|学会了|最近在学)/g,' ')
  const terms=contentTerms(subject)
  const accept=(f,weight)=>{
    if (!usable(f,ws,p,now) || f.depth===5 || !safe(f.body) || !safe(f.cue) || !safe(f.topic)) return
    const lower=[f.body,f.cue,f.topic].join(' ').toLowerCase()
    const matches=terms.filter(s=>lower.includes(s))
    if (weight<40 && matches.length<2 && !matches.some(t=>t.length>=4)) return
    const rank=weight+Math.min(28,matches.length*3)+(f.kind===x.kind?6:0)
    const existing=bag.get(f.id)
    if (!existing || rank>existing.rank) bag.set(f.id,{f,rank})
  }
  if (x.topic) {
    for (const f of mem.sql(`SELECT * FROM rd_facts WHERE workspace=? AND project=? AND topic_key=?
      AND status IN ('active','watch') ORDER BY updated DESC LIMIT 12`).all(ws,p,topicKey(x.topic))) accept(f,60)
  }
  const words=ftsTerms(terms.join(' ')).slice(0,48)
  if (words.length) for (const f of mem.sql(`SELECT f.* FROM rd_fact_index JOIN rd_facts f ON f.id=rd_fact_index.rowid
    WHERE rd_fact_index MATCH ? AND f.workspace=? AND f.project=? AND f.status IN ('active','watch')
    AND f.speaker='user' ORDER BY bm25(rd_fact_index),f.updated DESC LIMIT 18`).all(words.join(' OR '),ws,p)) accept(f,18)
  for (const [i,id] of vectors.slice(0,10).entries()) {
    for (const f of mem.sql(`SELECT f.* FROM rd_origins o JOIN rd_facts f ON f.id=o.fact_id WHERE o.turn_id=?
      AND o.turn_id NOT IN (SELECT turn_id FROM rd_hidden) AND f.workspace=? AND f.project=? LIMIT 6`).all(id,ws,p)) accept(f,54-i)
  }
  return [...bag.values()].sort((a,b)=>b.rank-a.rank||b.f.updated-a.f.updated).slice(0,3).map(({f})=>({
    id:f.id,revision:f.updated,summary:[...datedText(f.cue||f.body,f)].slice(0,64).join(''),
    ...(f.phase?{phase:phaseLabel(f)}:{}),...(f.valid_until?{until:untilLabel(f.valid_until)}:{})
  }))
}
