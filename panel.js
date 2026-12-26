import { GROUPS, STATES, OPTIONS, defaults, LEVELS, ceiling, tokens } from './settings.js'
import { describe, globalCandidate } from './memory.js'
import { workspaceKey } from './messages.js'
import { redact, noRecall, privateTurn, forgetIntent } from './extract.js'
import { compose } from './context.js'
import { setLevel } from './curation.js'
import { overview, readLevel } from './tiers.js'
import { PHASES, stage, untilLabel, datedText } from './lifetime.js'
import { mentionList, issueStats } from './matching.js'
import { ACTIONS, decisionSummary } from './decisions.js'
import { reviewPage, manualDecision } from './review.js'

function workspaces(mem) {
  return mem.sql(`SELECT workspace,max(last) AS last FROM (
    SELECT workspace,updated AS last FROM sessions UNION ALL
    SELECT workspace,updated FROM rd_facts UNION ALL
    SELECT workspace,updated FROM rd_projects UNION ALL
    SELECT workspace,time FROM rd_usage) GROUP BY workspace ORDER BY last DESC`).all().map(x=>x.workspace)
}

function page(mem,workspace,args) {
  const query=(args.search ?? '').trim().toLowerCase().slice(0,160)
  const page=Number.isSafeInteger(args.page)?Math.max(0,args.page):0
  const kind=Object.hasOwn(GROUPS,args.kind)?args.kind:''
  const now=mem.clock()
  const filters={
    watch:"status='watch' AND expires>? AND (valid_until IS NULL OR valid_until>?) AND phase<>'resolved'",
    paused:"status='paused'",retired:"status='retired'",
    active:"status='active' AND (valid_until IS NULL OR valid_until>?) AND phase<>'resolved' AND guarded<>2",
    review:"status<>'paused' AND guarded=2",
    expired:"status IN ('watch','active') AND valid_until<=?",
    ...Object.fromEntries(Object.keys(PHASES).map(key=>[key,"status IN ('watch','active') AND phase='"+key+"'"]))
  }
  const filter=Object.hasOwn(filters,args.status)?filters[args.status]:'1'
  const project=typeof args.project==='string'?args.project:''
  const matches=` FROM rd_facts WHERE workspace=? AND (?='' OR kind=?) AND ${filter}
    AND (?='' OR project=?) AND (?='' OR instr(lower(body||' '||tags||' '||project||' '||scenes||' '||cue||' '||topic),?)>0)
    AND (?=0 OR pinned=1)`
  const params=[workspace,kind,kind,...Array(filter.split('?').length-1).fill(now),project,project,query,query,args.pinned?1:0]
  const total=mem.sql('SELECT count(*) AS n'+matches).get(...params).n
  const actualPage=Math.min(page,Math.max(0,Math.ceil(total/24)-1))
  const facts=mem.sql('SELECT *'+matches+' ORDER BY pinned DESC,updated DESC,id DESC LIMIT 24 OFFSET ?')
    .all(...params,actualPage*24).map(r=>{
      const stats=issueStats(mem,r)
      return {...describe(r,mem.cfg,now),...stats,untilLabel:untilLabel(r.valid_until),origins:mem.origins(r.id,6),
        hasTimeline:r.status!=='paused' && (stats.mentions>1 || stats.occurrences>1 || !!r.slot && mem.history(r.id,workspace,2).length>1),
        sharedByProfile:r.shared===0 && globalCandidate(r,mem.cfg,now)}
    })
  const counts=mem.sql(`SELECT count(*) AS total,coalesce(sum(${filters.active}),0) AS active,
    coalesce(sum(${filters.watch}),0) AS watch,coalesce(sum(status='retired'),0) AS retired,
    coalesce(sum(${filters.expired}),0) AS expired,coalesce(sum(${filters.resolved}),0) AS resolved
    FROM rd_facts WHERE workspace=?`).get(now,now,now,now,workspace)
  counts.pending=mem.sql('SELECT count(*) AS n FROM rd_processed WHERE batch=?').get(workspace).n
  counts.isolated=mem.sql("SELECT count(*) n FROM rd_facts WHERE workspace=? AND speaker='quarantine'").get(workspace).n
  counts.archived=mem.sql('SELECT count(*) AS n FROM turns t JOIN sessions s ON t.session=s.id WHERE s.workspace=?').get(workspace).n
  const projects=mem.projects(workspace,500).map(p=>{
    const summary=mem.sql(`SELECT count(DISTINCT t.session) sessions FROM rd_turn_projects r JOIN turns t ON r.turn_id=t.id
      WHERE r.workspace=? AND r.project=? AND r.turn_id NOT IN (SELECT turn_id FROM rd_hidden)`).get(workspace,p.name)
    const latest=mem.sql(`SELECT id,body,state,speaker,phase,valid_until,created FROM rd_facts WHERE workspace=? AND project=?
      AND ${filters.active} AND speaker<>'note' ORDER BY updated DESC,id DESC LIMIT 4`).all(workspace,p.name,now)
      .map(f=>({...f,body:datedText(f.body,f)}))
    return {...p,...summary,latest}
  })
  return {workspace,projects,counts,total,facts,page:actualPage,
    usage:mem.sql('SELECT * FROM rd_usage WHERE workspace=?').get(workspace) ?? null,
    lastOrganizer:mem.get('lastOrganizer')}
}

export function manage(mem,worker,args) {
  if (!args || typeof args!=='object') throw new TypeError('参数无效')
  if (args.action==='importStatus') return worker.history.status()
  if (args.action==='importStop') return worker.history.cancel()
  mem.reload()
  const spaces=workspaces(mem)
  const workspace=workspaceKey(args.workspace || spaces[0] || process.cwd())
  if (!workspace) throw new RangeError('请填写工作区绝对路径')
  const id=Number(args.id)
  const value=args.value ?? {}
  switch (args.action) {
    case 'load':
      return { ...page(mem,workspace,args), spaces:spaces.includes(workspace)?spaces:[workspace,...spaces],
        historyImport:worker?.history?.status(),
        decisions:decisionSummary(mem,workspace),actionNames:ACTIONS,reviewStatus:worker?.reviews?.status(workspace),
        schema:OPTIONS, settings:mem.cfg, defaults, groups:GROUPS, states:STATES, phases:PHASES, levels:LEVELS }
    case 'importStart':
      if (!['all','workspace'].includes(args.scope)) throw new RangeError('请选择导入范围')
      return worker.history.start(args.scope==='workspace'?workspace:'')
    case 'reviewList':
      return {items:reviewPage(mem,workspace),status:worker.reviews.status(workspace)}
    case 'reviewOne':
      return manualDecision(mem,workspace,id,args.decision)
    case 'reviewBatch':
      return worker.reviews.run(workspace,{ids:args.ids,provider:args.provider,confirm:args.confirmCloud===true})
    case 'settings':
      if ((value.organizer==='deepseek' && mem.cfg.organizer!=='deepseek' ||
          value.reviewMode==='deepseek' && mem.cfg.reviewMode!=='deepseek') && args.confirmCloud!==true)
        throw new RangeError('请先确认开启额外的 DeepSeek 调用')
      if (value.globalProfile && !mem.cfg.globalProfile && args.confirmGlobal!==true)
        throw new RangeError('请先确认跨工作区使用个人概要')
      mem.configure(value)
      worker.notify()
      return mem.cfg
    case 'organize':
      if (!mem.cfg.automaticMemory) throw new RangeError('请先开启自动整理')
      worker.run()
      return true
    case 'project':
      mem.saveProject({...value,workspace})
      return true
    case 'create':
      if (typeof value.text!=='string') throw new RangeError('请填写内容')
      return mem.archive.transaction(()=>{
        const added=mem.add({text:value.text,kind:value.kind,state:value.state,project:value.project,
          score:value.score,shared:value.shared,pinned:value.pinned,permanent:value.permanent,
          tags:value.tags,scenes:value.scenes,speaker:'manual',phase:value.phase,until:value.until},{workspace})
        if (value.level!==undefined && !setLevel(mem,workspace,added,value.level,true)) throw new RangeError('请检查记忆层级')
        return added
      })
    case 'edit':
      return mem.archive.transaction(()=>mem.edit(id,workspace,value))
    case 'history':
      return mem.history(id,workspace,50).map(f=>({
        id:f.id,body:f.body,updated:f.updated,status:f.status,reasons:f.reasons,origins:f.origins,state:f.state,
        stage:stage(f,mem.clock()),mentions:f.mentions,occurrences:f.occurrences,
        evidence:f.mentions?mentionList(mem,f.id,12).map(e=>({...e,quote:redact(e.quote)})):[]
      }))
    case 'impact': return mem.previewRemoval(id,workspace)
    case 'forget':
      if (args.confirm!==true) throw new RangeError('请先确认暂停使用')
      return mem.archive.transaction(()=>mem.forget(id,workspace))
    case 'inspect': {
      const record=mem.sql(`SELECT t.question,t.reply,t.note,t.number,t.time FROM rd_facts f
        JOIN rd_origins o ON f.id=o.fact_id JOIN turns t ON t.id=o.turn_id
        JOIN rd_blocks b ON b.root=f.id JOIN rd_block_turns bt ON b.id=bt.block_id AND bt.turn_id=t.id
        WHERE f.workspace=? AND f.id=? AND f.speaker='quarantine' AND f.status='paused'
        AND NOT EXISTS(SELECT 1 FROM rd_block_turns r WHERE r.turn_id=t.id AND r.block_id<>b.id)`).get(workspace,id)
      if (!record) throw new RangeError('没有可单独核对的记录')
      return {question:redact(record.question),reply:redact(record.reply),note:redact(record.note),turn:record.number,time:record.time}
    }
    case 'resume':
      if (mem.fact(id,workspace)?.speaker==='quarantine' && args.confirm!==true) throw new RangeError('请先确认解除隔离')
      return mem.archive.transaction(()=>mem.resume(id,workspace))
    case 'purge':
      if (args.confirm!==true) throw new RangeError('请先确认永久删除范围')
      return mem.purge(id,workspace,args.version)
    case 'preview': {
      const previous=args.previous ?? {}
      if (mem.cfg.mode==='agent') {
        const query=String(args.query??'').slice(0,500)
        const level=[1,2,3,4,5].includes(args.level)?args.level:1
        const cap=ceiling(mem.cfg,level)
        const first=overview(mem,{workspace,query,previous})
        if (level===1 || !cap || privateTurn(query) || noRecall(query) || forgetIntent(query)) {
          return {...first,level,cap,base:first.cost,previous:{queued:first.queued}}
        }
        const next=readLevel(mem,{workspace,level,query,previous,remaining:cap-first.cost,offset:args.offset})
        return {cost:first.cost+tokens(next.text),text:next.text,base:first.cost,level,cap,
          rounds:next.rounds||0,previous:{turns:next.turns,focus:next.facts,project:next.project}}
      }
      const {text,cost,rounds,turns,focus,project,queued}=compose(mem,{workspace,session:'',query:String(args.query??'').slice(0,500),previous})
      return {text,cost,rounds,previous:{turns,focus,project,queued}}
    }
    case 'source': {
      const fact=mem.fact(id,workspace)
      if (!fact || fact.status==='paused') throw new RangeError('来源已暂停或删除')
      const origin=mem.origins(id,100).find(r=>r.id===args.turnId)
      if (!origin) throw new RangeError('未找到原文')
      const row=mem.archive.read(workspace,origin.session,origin.turn,origin.turn)[0]
      if (!row) throw new RangeError('来源已隐藏')
      return {...origin,question:redact(row.question),reply:redact(row.reply),note:redact(row.note)}
    }
    default: throw new RangeError('未识别的操作')
  }
}

// DSH's authenticated /api connection admits only owner peers to exact Fetch
// routes. No listening socket, unprotected local HTTP server or renderer DB access.
export function attachPanel(ctx,mem,worker) {
  ctx.inject?.(['connection'], app=>{
    app.connection.fetch.register({
      path:'/api/recall-desk',methods:['POST'],requestBody:'buffered',
      async fetch(request) {
        if (request.headers.get('content-type')?.split(';')[0].trim()!=='application/json') return new Response('',{status:415})
        const data=await request.json().catch(()=>null)
        if (data?.type!=='client-request' || data.method!=='recall-desk' || typeof data.rpcId!=='string') return new Response('',{status:400})
        let result
        try {
          result={ok:true,value:await manage(mem,worker,data.payload)}
        } catch (err) {
          result={ok:false,error:{code:'recall-desk/input',message:err instanceof RangeError || err instanceof TypeError ?
            err.message : '未能完成操作，请检查项目别名、记忆状态或稍后重试。',details:{}}}
        }
        return Response.json({type:'server-response',rpcId:data.rpcId,result},{headers:{'Cache-Control':'no-store'}})
      },
    })
  })
}
