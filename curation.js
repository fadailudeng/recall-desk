// The active conversation model proposes evidence and a reading depth. The
// plugin enforces provenance, thresholds, workspace and human-only controls.
import { normalized, safe, privateTurn, authored, explicit, questionEvidence } from './extract.js'
import { blocked } from './privacy.js'
import { activity } from './settings.js'
import { historical, proposedPhase, validity, expired } from './lifetime.js'
import { consistency, intactQuote } from './grounding.js'
import { relate } from './matching.js'
import { eventFields, UNCERTAIN, RETELL } from './events.js'

export const TYPES = {
  profile:['core','fact',1], preference:['core','preference',1], skill:['skill','fact',2],
  event:['recent','fact',2], project:['project','reported',3], plan:['core','plan',2],
  decision:['core','decision',3], guess:['core','inferred',3],
}

export function levelOf(f,cfg,now) {
  if (f.guarded===2) return 5
  if (f.depth===5 && historical(f,now)) return 5
  if (historical(f,now)) return 4
  if (f.pinned) return 1
  if (f.status==='retired') return 4
  const base=f.depth || (f.speaker==='assistant'||f.speaker==='note'?4:
    f.kind==='core'?1:f.kind==='skill'?2:f.kind==='project'?3:f.kind==='recent'?2:4)
  const resistance=activity(f,cfg,now)/Math.max(1,f.score)
  const down=resistance<.125?2:resistance<.5?1:0
  const count=Math.max(0,(f.uses||0)+(f.boosts||0)-(f.baseline||0))
  const up=cfg.reinforce ? Math.floor(count/cfg.usesToRise) : 0
  const floor=f.state==='inferred' || !['manual','user'].includes(f.speaker) ? 2 : 1
  return Math.min(base===5?5:4,Math.max(floor,base-Math.min(up,base-floor)+down))
}

export function setLevel(mem,workspace,id,level,manual=false) {
  const f=mem.fact(id,workspace)
  if (!Number.isInteger(level) || level<(manual?0:1) || level>5 || f?.status!=='active') return false
  if (level===5 && !mem.origins(id,1).length) return false
  if (!manual && (historical(f,mem.clock()) || f.guarded===2 || f.pinned || f.permanent || f.speaker==='manual' || f.shared===1 ||
      (level===1 && (f.state==='inferred' || f.speaker!=='user')))) return false
  // Moving an item is neither a new observation nor a successful use.
  mem.sql('UPDATE rd_facts SET depth=?,baseline=boosts+uses WHERE id=? AND workspace=?').run(level,id,workspace)
  return true
}

const clean=value=>typeof value==='string'?value.trim():''
export const numberOf=value=>{
  const n=Number(String(value??'').replace(/^M/i,''))
  return Number.isSafeInteger(n) && n>0 ? n : 0
}

// Accept punctuation/whitespace differences, never a model paraphrase as a quote.
function literal(text,quote) {
  if (!quote || quote.length<2 || quote.length>900) return ''
  if (text.includes(quote)) return quote
  const words=s=>s.replace(/[，,。.!！?？、；;：:\s“”「」"']/g,'')
  const term=words(quote)
  if (term.length<3) return ''
  const offsets=[]
  for (let i=0;i<text.length;i++) if (words(text[i])) offsets.push(i)
  const start=words(text).indexOf(term)
  return start<0?'':text.slice(offsets[start],offsets[start+term.length-1]+1)
}

export function proposal(mem,ws,question,raw,visible,at=mem.clock()) {
  if (!raw || privateTurn(question) || typeof raw!=='object' || !mem.cfg.automaticMemory || !mem.cfg.archiveText) return
  const event=eventFields(raw)
  if (!event || (event.eventType===RETELL && raw.replace!=null)) return
  const body=literal(question,clean(raw.quote))
  if (!body || !safe(body) || questionEvidence(question,body) || !intactQuote(question,body) ||
      !authored(question).text.includes(body) || blocked(mem,ws,[body])) return
  if (event.eventType===UNCERTAIN) {
    // No target, score, summary or side effect. The original utterance
    // already belongs to the archive and its normal privacy controls.
    if (raw.kind==='guess' || raw.replace!=null) return
    if (raw.same!=null && !visible.has(numberOf(raw.same))) return
    return {agent:true,text:body,speaker:'user',...event}
  }
  // Only a visible, existing self-report can provide the classification.
  if (raw.same!=null) {
    const id=numberOf(raw.same)
    const old=visible.has(id) && mem.fact(id,ws)
    if (!old || old.speaker!=='user') return
    const kind=old.kind==='project'?'project':old.kind==='skill'?'skill':old.kind==='recent'?'event':
      ['plan','preference','decision'].includes(old.state)?old.state:'profile'
    raw={kind,score:old.score,confidence:old.confidence,level:old.depth,...raw}
  }
  if (typeof raw.kind!=='string' || !Object.hasOwn(TYPES,raw.kind) ||
      [raw.score,raw.confidence].some(n=>!Number.isInteger(n)||n<0||n>100)) return
  if ((raw.replace!=null && !numberOf(raw.replace)) || (raw.same!=null && !numberOf(raw.same)) ||
      (raw.same && raw.replace) || (raw.separate && (raw.same || raw.replace)) ||
      (raw.separate!=null && typeof raw.separate!=='boolean')) return
  const topic=clean(raw.topic)
  const cue=clean(raw.brief)
  const project=clean(raw.project)
  if (topic.length>60 || cue.length>160 || project.length>60 || !safe([cue,topic,project].join(' '))) return
  if (blocked(mem,ws,[topic,cue,project])) return
  const type=raw.kind
  let [kind,state,depth]=TYPES[type]
  const certainty=Math.min(type==='guess'?65:99,raw.confidence)
  // A genuine direct request still needs an accepted model decision and
  // enough confidence. Never let an imperative turn a guess into a fact.
  const asked=type!=='guess' && certainty>=mem.cfg.confidenceFloor && explicit(question) &&
    (explicit(body) || explicit(question.slice(0,question.indexOf(body)).split(/[。！？\n]/).at(-1)))
  const importance=asked ? Math.max(raw.score,mem.cfg.persistentScore) : raw.score
  if (importance<mem.cfg.watchScore) return
  if (Number.isInteger(raw.level)&&raw.level>=1&&raw.level<=4) depth=raw.level
  if (project && type!=='guess') kind='project'
  let validUntil,phase
  try {
    validUntil=validity(body,state,raw.until,at)
    phase=proposedPhase(raw.phase,body)
  } catch { return }
  if (type==='guess' && (phase || event.eventType!==undefined)) return
  const item={text:body,speaker:type==='guess'?'model':'user',kind,state,score:importance,project,
    agent:true,certainty,depth,...consistency(body,cue,topic),validUntil,phase,
    ...event,episode:(type==='event' && !phase && validUntil==null) || phase==='open'||phase==='reopened',
    separate:raw.separate===true,asked,explicitUntil:raw.until!=null}
  if (raw.phase==='resolved' && phase!=='resolved') {
    item.cue=''
    item.guarded=true
  }
  const id=numberOf(raw.same??raw.replace)
  if (id && (!visible.has(id) || !relate(mem,ws,item,mem.fact(id,ws),!!raw.replace))) return
  return item
}

// Model-selected backfill can only cite the part of the user message shown by
// a level-5 result in this very turn. Re-check privacy again at commit time.
export function evidenceSource(mem,ws,id) {
  return mem.sql(`SELECT t.id,t.session,t.number,t.time,t.question,s.workspace
    FROM turns t JOIN sessions s ON t.session=s.id JOIN rd_processed p ON p.turn_id=t.id
    WHERE t.id=? AND s.workspace=? AND t.interrupted=0 AND p.pending IS NULL
    AND t.id NOT IN (SELECT turn_id FROM rd_hidden) AND t.id NOT IN (SELECT turn_id FROM rd_framed)
    AND NOT EXISTS(SELECT 1 FROM rd_decisions d WHERE d.turn_id=t.id AND d.reason='event')
    AND NOT EXISTS(SELECT 1 FROM rd_origins o WHERE o.turn_id=t.id AND o.speaker<>'reason')`).get(id,ws)
}

export function fromEvidence(mem,ws,raw,shown) {
  if (!raw || raw.eventType===UNCERTAIN || raw.replace || !['event','skill','profile'].includes(raw.kind) || !clean(raw.quote)) return
  let match
  for (const [id,segments] of shown) {
    if (!segments.some(s=>literal(s,raw.quote))) continue
    const row=evidenceSource(mem,ws,id)
    if (!row || !safe(row.question)) continue
    const item=proposal(mem,ws,row.question,raw,new Set(),row.time)
    if (!item) continue
    if (match) return // Two source conversations are ambiguous.
    match={...item,fromTurn:id,depth:Math.max(2,item.depth)}
  }
  return match
}

// Supersession may refer to an arbitrary property. Never let the model target
// a hidden or guessed ID or let a stale queued correction clobber a later one.
export function reconcile(mem,item,ws) {
  if (!item.replace) return true
  const old=mem.fact(item.replace,ws)
  if (!old || (old.status!=='active' && !(old.status==='watch' && item.phase && (old.expires>mem.clock()||old.phase==='resolved'))) ||
      expired(old,mem.clock()) || old.updated!==item.revision || old.pinned || old.permanent ||
      old.project!==item.project) return false
  if (item.certainty<mem.cfg.confidenceFloor || item.score<(item.progress?mem.cfg.watchScore:mem.cfg.persistentScore)) return false
  if (normalized(item.text)===old.fingerprint && old.phase===(item.phase||'') && old.valid_until===(item.validUntil??null)) return false
  item.slot=old.slot || ('revision-'+old.id)
  if (old.status==='watch') item.retireWatch=old.id
  if (!old.slot) mem.sql('UPDATE rd_facts SET slot=? WHERE id=?').run(item.slot,old.id)
  return true
}

export function describeCard(mem,id,item) {
  const f=mem.fact(id)
  if (!f || f.speaker==='manual') return
  const tags=Array.from(new Set([...JSON.parse(f.tags),item.topic].filter(Boolean)))
  const conf=item.speaker==='model'?Math.min(86,Math.round(item.certainty+16*Math.log2(f.observations))):
    Math.min(99,item.certainty+Math.min(8,f.observations-1)*3)
  mem.sql(`UPDATE rd_facts SET cue=?,topic=?,depth=CASE WHEN curated=1 THEN depth ELSE ? END,
    curated=1,confidence=?,tags=? WHERE id=?`).run(f.cue||(!f.guarded && !item.same ? item.cue:''),f.topic||item.topic,
      item.depth,conf,JSON.stringify(tags),id)
  mem.indexFact(id,f.body,f.project,tags,JSON.parse(f.scenes))
}

export function judgments(mem,ws,turn) {
  if (!mem.cfg.automaticMemory || !turn || turn.interrupted) return 0
  let changes=0
  for (const [id,level] of turn.moves??[]) {
    if (turn.seen?.has(id) && setLevel(mem,ws,id,level)) changes++
  }
  // A model must explicitly report usefulness. Fetching, previewing, or just
  // sending L1 does not count. A Set coalesces multiple tools in the same turn.
  for (const id of turn.used??[]) {
    if (!turn.seen?.has(id)) continue
    const now=mem.clock()
    changes+=mem.sql(`UPDATE rd_facts SET uses=uses+1,used_at=?,activated=max(activated,?)
      WHERE id=? AND workspace=? AND status='active' AND phase<>'resolved' AND guarded<>2
      AND (valid_until IS NULL OR valid_until>?)`).run(now,now,id,ws,now).changes
  }
  return changes
}

// An overview is only a sample. Work out the post-move distribution from
// the database so an assistant never needs to count visible lines.
export function projectedCounts(mem,ws,moves=new Map()) {
  const totals={L1:0,L2:0,L3:0,L4:0,L5:0}
  const now=mem.clock()
  for (const f of mem.sql(`SELECT id,kind,state,status,speaker,depth,activated,score,pinned,permanent,uses,boosts,baseline
    FROM rd_facts WHERE workspace=? AND status='active' AND phase<>'resolved' AND guarded<>2
    AND (valid_until IS NULL OR valid_until>?)`).iterate(ws,now)) {
    if (moves.has(f.id)) {
      f.depth=moves.get(f.id)
      f.baseline=f.uses+f.boosts
    }
    totals['L'+levelOf(f,mem.cfg,now)]++
  }
  return totals
}
