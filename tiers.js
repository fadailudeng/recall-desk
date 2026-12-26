// First-level facts are not selected by question keywords. On a read-only
// turn there is no housekeeping action to offer. The model picks deeper reads.
import { ceiling, STATES, activity, tokens, DAY } from './settings.js'
import { levelOf } from './curation.js'
import { redact, safe, privateTurn, noRecall, forgetIntent, personalSlot, projectOf, readOnlyTurn } from './extract.js'
import { byWords, rawTurn, trace, turnState } from './retrieval.js'
import { familyKey } from './schema.js'
import { historical, datedText, phaseLabel, stage, untilLabel, localDay } from './lifetime.js'
import { mentionList, issueStats, mentionedFacts } from './matching.js'

const uniq=xs=>[...new Set(xs)]
const short=(s,n)=>[...s].length>n?[...s].slice(0,n-1).join('')+'…':s
const date=localDay
const owned=f=>f.speaker==='user'||f.speaker==='manual'
const role=f=>f.speaker==='assistant'?'助手报告':f.speaker==='note'?'助手笔记':STATES[f.state]
const visible=f=>(f?.status==='active' || !!f?.temporaryClue) &&
  safe(f.body) && safe(f.cue||'') && safe(f.topic||'') && safe(f.project||'')
const address=f=>f.pending?'待整理':(f.foreign?'共享':'M'+f.id)
const topic=f=>f.project||f.topic||''
const line=s=>redact(s||'').replace(/\s+/g,' ').trim()
export const blank=()=>({text:'',cost:0,count:0,facts:[],turns:[],queued:[],focus:[],project:'',rounds:0,depth:0})

function title(f,n) {
  // A replacement may summarize the history starting with a superseded plan.
  // Never show a cropped fragment of that as today's decision.
  const state=phaseLabel(f) || (f.state==='correction'?'当前':'')
  const description=datedText(line((f.state==='correction' && !f.phase)||f.guarded ? f.body : f.cue || f.body),f)
  const label=line(topic(f))
  const prefix=label && !f.guarded && (f.phase||f.state!=='correction') && label.length<=(f.phase?26:10) &&
    !description.includes(label) ? label+'·':''
  const end=f.valid_until==null?'':'（'+untilLabel(f.valid_until)+'）'
  const size=f.guarded||f.phase?Math.max(84,n):n
  const summary=f.guarded && [...description].length>size?'原话有限定条件，请核对详情':description
  return short((state?state+'·':'')+prefix+summary,size)+end
}

// Group repetitive log series first. No prefix/suffix sampling before this
// grouping: a rare skill in the middle must compete with one drawing practice,
// not ten thousand copies. Full text search still covers every single record.
function representatives(mem,ws,now) {
  return mem.sql(`SELECT f.*,count(*) AS members,
    max((2*pinned+permanent)*10000000000000+updated) AS choice
    FROM rd_facts f INDEXED BY rd_series WHERE workspace=? AND status='active'
    AND (valid_until IS NULL OR valid_until>?) AND phase<>'resolved' AND guarded<>2
    GROUP BY kind,project,family`).all(ws,now)
}

function priority(f,cfg,now) {
  const live=activity(f,cfg,now)
  return 2000*f.pinned+100*f.permanent+f.score*.45+f.confidence*.2+live*.25+
    (f.curated?14:0)+(owned(f)?10:0)+(f.members>1?-Math.min(20,3*Math.log2(f.members)):0)+
    (f.speaker==='manual'?12:0)+Math.min(f.uses||0,8)
}
const best=(a,b)=>b.rank-a.rank || b.updated-a.updated || b.id-a.id

// One self-reported skill and one lived experience at most, never an
// inference. Each expires on its original deadline. Reading cannot promote it.
function temporary(mem,ws,now) {
  if (!ws || !mem.cfg.recentClues || !mem.cfg.association) return []
  const query=mem.sql(`SELECT * FROM rd_facts WHERE workspace=? AND status='watch'
    AND (kind=? OR (?='recent' AND kind IN ('core','project') AND phase<>'')) AND guarded<>2
    AND (state='fact' OR phase<>'') AND speaker='user' AND curated=1 AND confidence>=? AND score>=?
    AND (valid_until IS NULL OR valid_until>?) AND phase<>'resolved'
    AND expires>? ORDER BY updated DESC,id DESC LIMIT 1`)
  return ['recent','skill'].map(kind=>query.get(ws,kind,kind,mem.cfg.confidenceFloor,mem.cfg.watchScore,now,now))
    .filter(Boolean).map(row=>({...row,temporaryClue:true,depth:2}))
}

function directory(mem,workspace,session,now) {
  const list=representatives(mem,workspace,now)
  list.push(...temporary(mem,workspace,now))
  const shared=mem.sharedProfile(workspace)
  for (const f of shared) list.push({...f,foreign:true,cue:'',topic:''})
  for (const f of [...mem.queued(workspace,session),...mem.queued(workspace,session,true)]) {
    const foreign=f.workspace!==workspace
    list.push({...f,foreign,family:familyKey(f.fingerprint),...(foreign?{cue:'',topic:''}:{})})
  }
  const latest=new Map()
  for (const f of list) {
    if (f.slot && personalSlot(f.slot) && owned(f) && !f.project)
      latest.set(f.slot,Math.max(latest.get(f.slot)??0,f.updated))
  }
  const result=[]
  for (const f of list) {
    if (!visible(f) || f.guarded===2 || historical(f,now) || (!f.project && owned(f) && f.updated<latest.get(f.slot))) continue
    f.rank=priority(f,mem.cfg,now)
    f.level=levelOf(f,mem.cfg,now)
    result.push(f)
  }
  const families=new Set()
  return result.sort(best).filter(f=>{
    const key=[f.kind,f.project,f.family||f.fingerprint].join('\0')
    if (families.has(key)) return false
    families.add(key)
    return true
  })
}

function distinct(rows) {
  const topics=new Set(),priority=[],rest=[]
  for (const x of rows) {
    const tag=topic(x)||x.slot||x.kind
    if (topics.has(tag)) rest.push(x)
    else { topics.add(tag);priority.push(x) }
  }
  return [...priority,...rest]
}

// A dormant skill should have a route back even when the entire profile has
// aged out. Publish its topic only. Never show a fifth-level body here.
function oldTopics(entries,selected) {
  const rows=[]
  const seen=new Set()
  for (const f of entries) {
    if (f.foreign || f.pending || f.level!==4 || !owned(f) || selected.has(f.id)) continue
    const tags=Array.isArray(f.tags)?f.tags:JSON.parse(f.tags)
    const subject=line(topic(f)||tags.slice(-3).join('·'))
    if (!subject || !safe(subject) || seen.has(subject)) continue
    seen.add(subject)
    rows.push({id:f.id,text:address(f)+' '+short(subject,18)})
    if (rows.length===5) break
  }
  return rows
}

function capacity(mem,ws,entries,now) {
  const cfg=mem.cfg
  if (!cfg.automaticMemory || !cfg.background || cfg.toolAccess==='off') return null
  const last=mem.sql('SELECT * FROM rd_review WHERE workspace=?').get(ws)
  const cost=[0,0,0,0,0],eligible=[[],[],[],[],[]]
  for (const f of entries) {
    if (f.foreign || f.pending || f.temporaryClue || f.level>4) continue
    const d=f.level
    if (cost[d]<ceiling(cfg,d)+1) cost[d]+=tokens(title(f,d===1?54:150))+9
    if (!f.pinned && !f.permanent && f.speaker!=='manual' && f.shared!==1)
      eligible[d].push(f)
  }
  const depths=[1,2,3,4].filter(n=>cost[n]>ceiling(cfg,n) && eligible[n].length)
  if (!depths.length) return null
  // Round robin when more than one shelf needs attention, with a cooldown.
  const next=depths.find(d=>d>Number(last?.fingerprint||0))||depths[0]
  const due=!last || now-last.last>=DAY
  // Let the model judge the low-priority tail, not only the winners.
  // Rotate a second candidate through the interior on successive reviews.
  const list=eligible[next],index=Math.floor(now/DAY)%list.length
  return {level:next,due,candidates:uniq([list.at(-1),list[index]])}
}

export function overview(mem,{workspace:ws,query='',session='',now=mem.clock(),previous={}}) {
  const cfg=mem.cfg
  const cap=ceiling(cfg,1)
  if (!cfg.automaticRecall || !cap || privateTurn(query) || noRecall(query) || forgetIntent(query)) return blank()
  const entries=directory(mem,ws,session,now)
  const review=readOnlyTurn(query)?null:capacity(mem,ws,entries,now)
  const header='【Recall Desk 一级·仅供参考】'
  const lines=[header]
  const facts=[],pending=[],selected=new Set()
  let reviewShown=false
  let price=tokens(header)
  function put(s,limit=cap) {
    const n=1+tokens(s)
    if (price+n>limit) return false
    price+=n
    lines.push(s)
    return true
  }
  function offer(f,limit=cap) {
    if (selected.has(f.id)) return
    const link=f.level>1 && !f.foreign
    const label=address(f)+(link?'→L'+f.level:'')+(f.state==='inferred'?' 推测':f.temporaryClue?' 短期':'')
    let hint=title(f,link?34:54)
    if (!selected.size && limit===cap && cap<110) {
      while (hint.length>5 && price+tokens(label+' '+hint)+1>cap) hint=short(hint,Array.from(hint).length-1)
    }
    if (!hint || !put(label+' '+hint,limit)) return
    selected.add(f.id)
    if (f.pending && !f.foreign) pending.push(f.pending)
    else if (!f.foreign) facts.push(f.id)
  }
  const first=entries.filter(f=>f.level===1)
  // Low-confidence inferences are visible only if the model requests a read.
  const clues=cfg.association?distinct(entries.filter(f=>f.level>1 && f.level<=3 && owned(f)
    && (!f.foreign || f.level<=2) && f.confidence>=cfg.confidenceFloor)):[]
  for (const f of first) if (f.pinned) offer(f)
  if (review?.due && cfg.association) {
    const limit=Math.floor(cap*.55)
    const rows=review.candidates.filter(x=>!selected.has(x.id))
    while (rows.length) {
      const hint=rows.map(f=>address(f)+' '+title(f,22)).join('；')
      if (put('L'+review.level+' 已满，评估是否 move 下沉：'+hint,limit)) {
        for (const f of rows) {facts.push(f.id);selected.add(f.id)}
        reviewShown=true
        break
      }
      rows.pop()
    }
  }
  const anchors=cfg.association?oldTopics(entries,selected):[]
  const room=anchors.length?Math.min(Math.floor(cap*.2),100):0
  const reserve=clues.length?Math.min(Math.floor(cap*.37),180):0
  for (const f of distinct(first)) offer(f,cap-reserve-room)
  for (const f of clues) if (f.temporaryClue) offer(f,cap-room)
  for (const f of clues) offer(f,cap-room)
  while (anchors.length) {
    const route='历史目录（L4，非现状）'+anchors.map(a=>a.text).join(' / ')
    if (tokens(route)<=Math.max(room,cap-price-1) && put(route)) {
      for(const a of anchors){selected.add(a.id);facts.push(a.id)}
      break
    }
    anchors.pop()
  }
  for (const f of first) offer(f)
  for (const f of clues) offer(f)
  if (!selected.size && !reviewShown) {
    if (!cfg.association || !entries.some(f=>!f.foreign && f.level>=4) || !put('还有历史资料。L4 查经过，L5 查原文。')) return blank()
  }
  const text=lines.join('\n')
  return {...blank(),text,cost:tokens(text),depth:1,facts,count:selected.size,queued:uniq(pending),
    focus:previous.focus??[],project:previous.project||'',review:reviewShown?review.level:0}
}

export function noteReview(mem,ws,level) {
  if (level) mem.sql('INSERT OR REPLACE INTO rd_review(workspace,last,fingerprint) VALUES(?,?,?)')
    .run(ws,mem.clock(),String(level))
}

const refs=(query,c)=>uniq(Array.from(query.matchAll(new RegExp('(?:^|[^A-Za-z0-9])'+c+'(\\d+)(?![A-Za-z0-9])','ig')),x=>Number(x[1])))
  .filter(n=>Number.isSafeInteger(n)&&n>0).slice(0,12)

// The model may send several phrasings in one query. Keep at most four
// unique branches, preserving the first spelling for evidence snippets.
export function queryParts(text) {
  const parts=new Map()
  for (const term of text.split(/[\n，,；;、|｜]/).map(t=>t.trim()).filter(Boolean)) {
    const key=term.normalize('NFKC').toLowerCase().replace(/\s+/g,' ')
    if (!parts.has(key)) parts.set(key,term)
    if (parts.size===4) break
  }
  return [...parts.values()]
}
function lookupRows(mem,ws,session,q,ids,now,level,previous) {
  const projects=ws?mem.projects(ws,500):[]
  const project=projectOf(q,projects)
  const terms=uniq([q,...queryParts(q).filter(x=>x.length>=2)])
  const pool=new Map()
  const add=(x,weight)=>{
    if (x && historical(x,now) && !ids.includes(x.id) && (!q || weight<200)) return
    if (x && level>=4 && (x.status==='retired'||x.status==='watch' && (x.phase||historical(x,now)))) x={...x,archived:true}
    if (!(x?.archived?visible({...x,status:'active'}):visible(x)) || (ws && x.workspace!==ws)) return
    const merit=weight+priority(x,mem.cfg,now)
    if ((pool.get(x.id)?.rank??-Infinity)<merit)
      pool.set(x.id,{...x,rank:merit,level:levelOf(x,mem.cfg,now)})
  }
  for (const id of ids) add(mem.fact(id,ws),1000)
  if (ids.length && !q.replace(/M\d+|[，,；;、|\s]/gi,'')) {
    for (const recent of temporary(mem,ws,now)) if (ids.includes(recent.id)) add(recent,1000)
    return {rows:ids.map(id=>pool.get(id)).filter(Boolean)}
  }
  const exactProject=projects.find(p=>p.name===project)
  if (exactProject) {
    for (const f of mem.sql(`SELECT * FROM rd_facts WHERE workspace=? AND project=?
      AND status='active' ORDER BY updated DESC LIMIT 48`).all(ws,project)) add(f,290)
  }
  for (const term of terms) {
    if (level>=4) for (const {id} of mentionedFacts(mem,ws,term)) add(mem.fact(id,ws),420)
    for (const [i,f] of byWords(mem,ws,term,36,level>=4).entries()) {
      if (f.status==='retired' && !ids.includes(f.id) && f.slot) {
        const latest=mem.sql("SELECT * FROM rd_facts WHERE workspace=? AND project=? AND slot=? AND (status='active' OR status='watch' AND phase<>'') ORDER BY updated DESC,id DESC LIMIT 1")
          .get(f.workspace,f.project,f.slot)
        if (latest) {add(latest,260-i*3);continue}
      }
      add(f,260-i*3)
    }
  }
  if (ws) {
    for (const id of (previous.focus||[]).slice(0,4)) add(mem.fact(id,ws),q?15:150)
    for (const f of directory(mem,ws,session,now)) {
      const matches=terms.some(t=>t.length>=2 && [f.body,f.cue,f.topic,f.project].some(x=>x?.toLowerCase().includes(t.toLowerCase())))
      const fit=level===2?['skill','core','recent'].includes(f.kind):level===3?f.kind==='project':!!f.slot
      // Shared summaries are usable only as brief profile context. Never
      // expose a foreign origin, project location, or private transition.
      if (f.foreign) continue
      add(f,ids.includes(f.id)?1000:matches?300:fit?30:0)
    }
  }
  const seen=new Set()
  const sorted=[...pool.values()].sort(best).filter(f=>{
    const key=f.project+'\0'+(f.family||f.fingerprint)
    if (!ids.includes(f.id) && seen.has(key)) return false
    seen.add(key)
    return true
  })
  const targeted=sorted.some(x=>x.rank>=200)
  return {project:exactProject,rows:targeted?sorted.filter(x=>x.rank>=195):distinct(sorted)}
}

function recordOf(mem,f,ws,level,now) {
  const data={id:address(f),type:f.temporaryClue?'近期自述·观察中':role(f),confidence:f.confidence,when:date(f.updated),
    ...(f.topic?{topic:f.topic}:{}),...(f.project?{project:f.project}:{}),text:datedText(line(f.body),f),
    ...(f.phase||f.valid_until||f.archived?{status:stage(f,now)}:{}),
    ...(f.valid_until?{until:untilLabel(f.valid_until)}:{})}
  if (level<4 && f.slot && mem.sql(`SELECT 1 FROM rd_facts WHERE workspace=? AND project=? AND slot=? AND status='retired' LIMIT 1`)
      .get(f.workspace,f.project,f.slot)) data.next=4
  if (level>=4 && !f.pending) {
    const sequence=mem.history(f.id,f.workspace,10)
    if (sequence.length>1) data.history=sequence.map(x=>({id:'M'+x.id,when:date(x.updated),
      status:stage(x,now),text:x.guarded===2 || x.depth===5?'仅回查原文':datedText(line(x.body),x),
      ...(x.mentions>1 || x.occurrences>1?{mentions:x.mentions,occurrences:x.occurrences}:{}),
      ...(x.reasons.length?{reasons:x.reasons.map(line)}:{}),sources:x.origins.map(o=>'T'+o.id)}))
    else {
      const reasons=mem.reasons(f.id)
      if (reasons.length) data.reasons=reasons.map(line)
    }
    data.sources=mem.origins(f.id,4).map(o=>'T'+o.id)
    const stats=issueStats(mem,f)
    if (stats.mentions>1 || stats.occurrences) Object.assign(data,stats)
    if (sequence.some(x=>x.id===f.id && (x.mentions>1 || x.occurrences>1 || stats.mentions>1))) data.evidence=mentionList(mem,f.id,5).filter(x=>safe(x.quote)).map(x=>({
      id:x.source,when:date(x.time),quote:short(line(x.quote),120),newEvent:x.occurrence,eventCount:x.eventCount,...(x.eventType!=null?{eventType:x.eventType}:{})}))
  }
  if (ws===null) data.workspace=redact(f.workspace)
  return data
}

const json=JSON.stringify
function pack(level,capacity,received) {
  const data={level,items:[]}
  const shown=[],rows=[],repeated=new Set()
  function add(item,id,turn) {
    if (turn && received?.has(json(item))) {
      repeated.add(item.id)
      return true
    }
    data.items.push(item)
    if (tokens(json(data))>capacity) { data.items.pop();return false }
    if (id>0) shown.push(id)
    if (turn>0) rows.push(turn)
    return true
  }
  function finish(extra={}) {
    const body=data.items.length||repeated.size||data.notice?data:{...data,notice:'没有符合条件的可见资料，或剩余额度不足。'}
    if (repeated.size) {
      const labels=[...repeated]
      if (tokens(json({...body,alreadyRead:labels}))<=capacity) body.alreadyRead=labels
    }
    const text=json(body)
    return {text:tokens(text)<=capacity?text:'',facts:shown,turns:rows,level,...extra}
  }
  return {add,finish,data}
}

export function readLevel(mem,{workspace:ws,session='',level,query='',remaining,previous={},vectors=[],offset=0,now=mem.clock(),received,userOnly=false}) {
  const max=Math.max(0,Math.min(remaining??Infinity,ceiling(mem.cfg,level)))
  const out=pack(level,max,received)
  if (max<32 || ![2,3,4,5].includes(level)) return out.finish()
  const branches=queryParts(query.trim().slice(0,360))
  const q=branches.join(' | ')
  const ids=refs(q,'M')
  if (level===5) {
    const originals=refs(q,'T')
    if (originals.length===1 && /^T\d+$/i.test(q)) {
      const id=originals[0],r=rawTurn(mem,ws,id)
      if (r) {
        const user=redact(r.question),assistant=r.interrupted?'':redact(r.reply)
        const content='用户原话\n'+user+(!userOnly && assistant?'\n助手回复\n'+assistant:'')+(!userOnly && r.note?'\n助手笔记\n'+redact(r.note):'')
        const source={id:'T'+id,session:r.session,turn:r.number,when:date(r.time),
          ...turnState(mem,id,now).metadata,
          ...(r.framed?{context:'可能是引用或玩笑'}:{}),...(r.interrupted?{interrupted:true}:{})}
        const start=Number.isSafeInteger(offset)&&offset>0?offset:0
        const unicode=Array.from(content)
        let low=1,high=Math.min(unicode.length-start,Math.floor(max*3)),best
        while (low<=high) {
          const n=Math.floor((low+high)/2)
          const item={...source,offset:start,text:unicode.slice(start,start+n).join(''),
            ...(start+n<unicode.length?{nextOffset:start+n}:{})}
          if (tokens(json({level,items:[item]}))<=max) {best=item;low=n+1}
          else high=n-1
        }
        if (best) out.add(best,null,id)
      }
      return out.finish()
    }
    const anchors=ids.length?ids:(previous.focus||[])
    const parts=branches.filter(x=>x.length>=2&&!/^[MT]\d+$/i.test(x))
    const transient=temporary(mem,ws,now).filter(x=>anchors.includes(x.id)).flatMap(x=>mem.origins(x.id,1).map(o=>o.id))
    const recentSources=ws && !originals.length && !ids.length && (!q || /近期|最近|困难|不便|困扰/.test(q))
      ? mem.sql(`SELECT t.id FROM turns t JOIN sessions s ON t.session=s.id
          WHERE s.workspace=? AND t.session<>? AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
          AND t.id NOT IN (SELECT turn_id FROM rd_framed) AND t.interrupted=0
          AND NOT EXISTS(SELECT 1 FROM rd_origins o WHERE o.turn_id=t.id)
          ORDER BY t.id DESC LIMIT 3`).all(ws,session).map(x=>x.id) : []
    const source=trace(mem,{workspace:ws,query:q||'原话',exclude:session,project:ws?projectOf(q,mem.projects(ws,500)):'',
      facts:anchors,turns:originals.length?originals:[...transient,...recentSources,...(ids.length?[]:[...(previous.turns||[]),...(previous.queued||[])])],
      queries:branches.length>1?parts:[],vectors,userOnly,budget:Math.max(0,max-32),compact:max<1200})
    out.data.gaps=source.gaps
    for (const [i,packet] of source.evidence.entries()) {
      const id=source.ids[i]
      out.add({id:'T'+id,...packet},null,id)
    }
    if (!source.candidates) out.data.notice='没有找到原文。请勿重复相同查询，无其他线索就回答不知道。'
    return out.finish({rounds:source.rounds,noHits:!source.candidates})
  }
  const {rows,project}=lookupRows(mem,ws,session,q,ids,now,level,previous)
  if (level>=3 && project) out.add({name:project.name,aliases:project.aliases,goal:line(project.goal),location:line(project.location)})
  const beyond=[]
  for (const f of rows.slice(0,64)) {
    if (f.level>level) {beyond.push(f);continue}
    const entry=recordOf(mem,f,ws,level,now)
    if (!out.add(entry,f.id) && (entry.history?.length || entry.text.length>180)) {
      // Retain the current decision and nearby changes when the chain is long.
      if (entry.history) {
        while (entry.history.length>1) {
          entry.history.shift()
          entry.earlier=true
          if (out.add(entry,f.id)) break
        }
      } else out.add({...entry,text:short(entry.text,180),truncated:true},f.id)
    }
  }
  if (beyond.length) {
    for (const f of beyond.slice(0,6)) {
      if (f.level===5 && level<4) continue
      const pointer={id:address(f),next:f.level,hint:f.level===5?'仅回查原文':historical(f,now)?
        stage(f,now)+'·'+short(line(f.topic||f.body),28):title(f,36)}
      if (f.level===5) pointer.sources=mem.origins(f.id,2).map(o=>'T'+o.id)
      out.add(pointer,f.id)
    }
  }
  return out.finish({project:project?.name})
}
