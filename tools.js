import { searchWithVectors } from './ollama.js'
import { workspaceKey } from './messages.js'
import { tokens } from './settings.js'
import { redact, safe, privateTurn, banter, forgetIntent, explicit, aboutMe, why, followUp, noRecall } from './extract.js'
import { evidence, lookup, rawTurn, trace, turnId } from './retrieval.js'

import { ackOnly, readOnlyTurn } from './extract.js'
import { act, actionFields, lookupFields } from './agent.js'

const scopeField={ type:'string',enum:['workspace','all'],description:'仅用户明确要求跨工作区时可用 all。' }
const queryField={type:'string',minLength:1,maxLength:350}
const semanticField={type:'boolean',description:'用本机 Ollama 的 bge-m3 补充语义候选。'}
const sessionField={type:'string',minLength:1,maxLength:180}
const turnField={type:'integer',minimum:1}
const json = data => JSON.stringify(data)
const agentTools=['recall_desk','recall_desk_lookup']
const names=[...agentTools,'recall_desk_list','recall_desk_search','recall_desk_read','recall_desk_trace','recall_desk_remember']

// DSH 0.3 removed register(def, {when}). Scope its replacement to the
// *individual agent*, never to the process or to a sibling conversation.
export function toolVisibility(ctx) {
  const masks=new WeakMap()
  return (agent,question,cfg)=>{
    const service=agent?.ctx?.tools
    if (typeof service?.restrict!=='function') return
    const deny=names.filter(name=>agent.session?.header?.origin==='subagent' || !available(name,question,cfg))
    const key=deny.join()
    const prior=masks.get(agent)
    if (prior?.key===key) return
    prior?.release()
    masks.delete(agent)
    if (!deny.length) return
    const release=service.restrict({deny})
    masks.set(agent,{key,release})
  }
}

export function available(name,question,cfg) {
  if (cfg.toolAccess==='off' || privateTurn(question) || (noRecall(question)&&!(cfg.mode==='agent'&&ackOnly(question))) || forgetIntent(question) ||
      /(?:不要|不用|别|禁止|请勿)(?:再|去)?(?:调|使)?用(?:任何|其他|记忆|搜索)?工具|no tools|without tools/i.test(question)) return false
  if (cfg.mode==='agent') return agentTools.includes(name) && name===(readOnlyTurn(question)?'recall_desk_lookup':'recall_desk')
  if (agentTools.includes(name)) return false
  if (name==='recall_desk_remember' && (!cfg.automaticMemory||!cfg.archiveText||banter(question))) return false
  if (cfg.toolAccess==='always' || !question || /recall[ _-]?desk/i.test(question)) return true
  const history=/历史|记忆|回忆|记得|之前|过去|上次|上回|当时|昨天|前天|上周|原话|原文|出处|印象|曾经|工作区|会话|以前|聊过|做过|说过|确认过|哪次|怎么定|继续|接着|到哪了|进度|进展|决定|方案|更正|追溯|后来|资料来源|当初|变更|记错|漏掉|remember|history|previous|recall|last time|prior chat/i.test(question)
  if (name==='recall_desk_remember') return explicit(question)||/整理.{0,10}(?:笔记|记忆)|记到|存到记忆|留个记录|保存这个|帮我记/.test(question)
  if (name==='recall_desk_list') return /历史|会话|对话|工作区|哪次|什么时候|找.{0,8}聊|sessions?|conversations?/i.test(question)
  return history || aboutMe(question) || why(question) && followUp(question) ||
    /M\d+|我.{0,6}(?:偏好|习惯|学到|计划|想法)|我(?:们|做的|手上的|手头的|最近的|正在做的|的)项目|项目.{0,12}(?:状态|决定|是什么|最终|做了|用什么|格式|进度)|再详细|证据|细节|理由|补搜|搜一下/i.test(question)
}

// Read the center before its neighbors and keep the emitted fields in one
// reading budget. Offsets refer to the redacted view, so paging never exposes
// the other half of a secret. Avoid splitting UTF-16 surrogate pairs.
export function pageTurns(records,turn,field,offset,budget) {
  const result=[],omitted=[]
  const names=field?[field]:['question','reply','note']
  let used=2
  const ordered=[...records].sort((a,b)=>Math.abs(a.turn-turn)-Math.abs(b.turn-turn))
  for (const row of ordered) {
    const {question,reply,note,...rest}=row
    const values=names.map(k=>[k,redact(row[k])])
    function read(length) {
      let end=offset+length
      while (end>offset && values.some(([,v])=>/[\ud800-\udbff]/.test(v.charAt(end-1)))) end--
      const data=Object.fromEntries(values.map(([k,v])=>[k,v.slice(offset,end)]))
      const more=values.some(([,v])=>v.length>end)
      return {...rest,...data,truncated:more,...(more?{nextOffset:end}:{})}
    }
    let high=field?3000:1600,low=1,best,first=true
    while (low<=high) {
      const n=first?high:Math.floor((low+high+1)/2)
      first=false
      const entry=read(n)
      const price=tokens(json(entry))+1
      if (price+used<=budget && (!entry.truncated || entry.nextOffset>offset)) {
        best={entry,price}
        low=n+1
      } else {
        high=n-1
      }
    }
    if (!best) { omitted.push(row.turn);continue }
    used+=best.price
    result.push(best.entry)
  }
  return {turns:result.sort((a,b)=>a.turn-b.turn),...(omitted.length?{omittedTurns:omitted}:{})}
}

export function setupTools(ctx,mem,active) {
  const archive=mem.archive
  let embedding=false
  async function semantic(workspace,query,exclude,signal,enabled,timeout=0) {
    if (!enabled) return {vectors:[],method:'keyword'}
    if (embedding) return {vectors:[],method:'keyword',notice:'本机正在生成向量，先返回关键词结果。'}
    embedding=true
    try {
      const limit=timeout?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):signal
      const result=await searchWithVectors(archive,workspace,query,exclude,limit)
      return {vectors:result.ids.filter(id=>result.semantic.includes(id)),method:'hybrid',...(result.pending?{notice:'向量未全部生成，关键词仍可查全部可见记录。'}:{})}
    } catch {
      signal.throwIfAborted()
      return {vectors:[],method:'keyword',notice:'本机 BGE-M3 暂不可用，已返回关键词结果。'}
    } finally { embedding=false }
  }
  function tool(name, description, properties, required, run) {
    ctx.effect(()=>ctx.tools.register({
      name,description,parameters:{type:'object',properties,required,additionalProperties:false},
      output:{schema:{type:'string'},render:(_args,result)=>[{type:'text',text:result}]},
      async execute(args,exec) {
        exec.signal.throwIfAborted()
        const session=exec.agent?.session
        const ws=workspaceKey(session?.header?.cwd)
        if (!ws || session?.header?.origin==='subagent') return json({notice:'该会话无法访问个人记忆。'})
        const current=active.get(session)
        const question=current?.user.join('\n\n') || current?.claimed || ''
        const cfg=mem.reload()
        const isAgent=agentTools.includes(name)
        if (!current || current.forgetHandled || cfg.toolAccess==='off' ||
            isAgent!==(cfg.mode==='agent') || privateTurn(question) ||
            (noRecall(question)&&!(isAgent&&ackOnly(question))) || forgetIntent(question) ||
            (isAgent && !available(name,question,cfg))) return json({notice:'本轮不访问记忆。'})
        if (args.scope==='all' && !cfg.crossWorkspace) return json({notice:'设置中已关闭跨工作区回查。'})
        if (args.scope==='all' && !/跨(?:工作区|目录|项目)|所有(?:的)?(?:工作区|项目|目录|对话|会话)|全(?:部|局|库)(?:的)?(?:工作区|项目|对话|会话|搜索|查|找|检索)|其他(?:的)?工作区|别的工作区|all workspaces|across workspaces/i.test(question)) {
          return json({notice:'请先取得本轮用户明确的跨工作区查询要求。'})
        }
        const workspace=args.scope==='all'?null:ws
        if (isAgent) return act(mem,args,{workspace,ws,session,signal:exec.signal},current,question,semantic)
        return json(await run(args,{workspace,session,exclude:session.id,signal:exec.signal}))
      },
    },{when:({agent})=>{
      const session=agent?.session
      if (!session || session.header?.origin==='subagent') return false
      const turn=active.get(session)
      return available(name,turn?.claimed || turn?.user.join('\n') || '',mem.cfg)
    }}),name)
  }

  tool('recall_desk','个人记忆。只提问不保存。',actionFields,[])
  tool('recall_desk_lookup','只查记忆，概要够用可直接答。',lookupFields,[])

  tool('recall_desk_list','列出近期已归档的 DSH 会话。',{scope:scopeField},[],(_args,{workspace})=>({
    platform:'dsh',sessions:archive.list(workspace).map(({workspace:where,title,...rest})=>({
      ...rest,title:redact(title),...(workspace===null?{workspace:redact(where)}:{}),
    })),
  }))

  tool('recall_desk_search','搜索其他会话的用户原话、完整问答和笔记。返回出处，可接着回读。',
    {scope:scopeField,query:queryField,semantic:semanticField},['query'],async(args,env)=>{
      const {workspace,exclude,signal}=env
      const {vectors,...meta}=await semantic(workspace,args.query,exclude,signal,args.semantic ?? mem.cfg.semantic)
      const ids=lookup(mem,{workspace,exclude,query:args.query,vectors})
      const matches=ids.map(id=>rawTurn(mem,workspace,id)).filter(Boolean)
        .map(r=>({...evidence(r,args.query,{wide:workspace===null,compact:true}),title:redact(r.title)}))
      return {...meta,matches}
    })

  tool('recall_desk_read','按会话和回合读取原文及相邻回合。长文用 nextOffset 继续读取。',
    {scope:scopeField,session:sessionField,turn:turnField,radius:{type:'integer',minimum:0,maximum:4},
      offset:{type:'integer',minimum:0},field:{type:'string',enum:['question','reply','note']}},
    ['session','turn'],({session,turn,radius,offset=0,field},{workspace})=>{
      radius ??= offset||field ? 0 : 1
      const records=archive.read(workspace,session,Math.max(1,turn-radius),turn+radius)
      for (const row of records) {
        if (mem.sql('SELECT 1 FROM rd_framed WHERE turn_id=?').get(turnId(mem,workspace,session,row.turn))) {
          row.context='含引用、示例或玩笑，不应当作用户的事实。'
        }
      }
      const result=pageTurns(records,turn,field,offset,mem.cfg.readingBudget)
      if (workspace && result.turns.some(r=>r.turn===turn)) mem.wake(mem.references(workspace,session,turn).map(x=>x.id),workspace)
      return {platform:'dsh',session,offset,...result}
    })

  tool('recall_desk_trace','追问理由、原话或更正时，从 M 编号或来源回合向前后读，同时独立搜原文。证据不足可带上不同说法补搜。',
    {scope:scopeField,query:queryField,memoryId:{type:'integer',minimum:1},session:sessionField,turn:turnField,
      queries:{type:'array',items:queryField,maxItems:4},semantic:semanticField},['query'],async(args,env)=>{
      const {workspace,exclude,signal,session}=env
      const {vectors,...meta}=await semantic(workspace,args.query,exclude,signal,args.semantic ?? mem.cfg.semantic)
      const current=active.get(session)
      const facts=args.memoryId?[args.memoryId]:(current?.context?.focus ?? [])
      const turns=args.memoryId||args.session?[]:[...(current?.context?.queued??[])]
      if (args.session && args.turn) {
        const source=turnId(mem,workspace,args.session,args.turn)
        if (source) turns.push(source)
      }
      const {ids,...result}=trace(mem,{workspace,query:args.query,exclude,vectors,facts,turns,
        queries:args.queries,project:args.memoryId||args.session?'':current?.context?.project})
      if (workspace && args.memoryId && result.evidence.length) mem.wake([args.memoryId],workspace)
      return {...meta,...result}
    })

  tool('recall_desk_remember','给当前回合附上一条已确认的决定、事实或待办，可多次调用。不会覆盖本轮先前笔记。',
    {note:{type:'string',minLength:1,maxLength:900},project:{type:'string',maxLength:60},
      kind:{type:'string',enum:['core','skill','project','recent','temporary']}},['note'],(args,{session})=>{
      const current=active.get(session)
      if (!mem.cfg.archiveText || !mem.cfg.automaticMemory || !current?.user.length || privateTurn(current.user.join('\n')) || banter(current.user.join('\n'))) {
        return {queued:false,message:'本轮未开启记忆，或不是用户发起的回合。'}
      }
      const text=args.note?.trim()
      const question=current.user.join('\n\n')
      if (mem.framing(session.id,current.turn,question).text!==question) {
        return {queued:false,message:'本轮可能包含举例或玩笑，未保存助手笔记。'}
      }
      if (!text || !safe(text) || !safe(args.project ?? '') || current.notes.length>=12) {
        return {queued:false,message:'请检查空内容、敏感信息或本轮笔记数量。'}
      }
      if (!current.notes.some(n=>n.text===text)) current.notes.push({text,kind:args.kind,project:args.project})
      return {queued:true,session:session.id,turn:current.turn,count:current.notes.length}
    })
  return semantic
}
