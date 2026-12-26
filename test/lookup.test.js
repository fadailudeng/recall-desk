import test from 'node:test'
import assert from 'node:assert/strict'
import {scenario} from './scenario.js'
import {ws,other} from './support.js'
import {defaults,tokens} from '../settings.js'
import {readOnlyTurn,questionEvidence} from '../extract.js'
import {instruction,lookupFields,actionFields,userQuoteOnly,foldReads} from '../agent.js'
import {available} from '../tools.js'
import {decisionSummary} from '../decisions.js'
import {queryParts,readLevel} from '../tiers.js'

const first='我常用木版画记录沿途风景。'
const ask='我上次用什么方式记录风景？'
const save={kind:'skill',quote:first,score:80,confidence:90}
const raw=(d,q)=>d.read(5,q).items

test('narrow schema for direct lookups; memory remains available for unfamiliar topics',()=>{
  const read=['我在哪所学校读书？只说校名，如果不知道就说不知道。','我上周写的服务端用什么协议？我练习过哪些部分？',
    '那次旅途一共用了多久？请附上我当时说的原话，不确定就直说。','我还没学完第二章，对吗？',
    '旧项目从前选择哪个格式？为什么改了？60字以内。','我上次的选择是啥','我说过我喜欢青柠吗？',
    '能帮我查一下当时的方案吗？','请回忆关于竹刻的决定。','Did I prefer tea over coffee?','What was my last idea?']
  const write=['我决定暂缓这门考试。','我也在学编曲，谁适合当入门老师？','我刚试过 TCP，之前那本书叫什么？',
    '我喜欢研究为什么天空会变色。','我想学什么就学什么。','我不知道自己想要什么。','确认一下，我的目标确实是考研。',
    '我上次想做什么？请补记那件事。','我昨天做了一次练习。接下来怎么办？','I play piano. What did I play before?']
  for (const q of [...read,...write]){
    const mode=read.includes(q)
    assert.equal(readOnlyTurn(q),mode,q)
    assert.equal(available('recall_desk',q,defaults),!mode,q)
    assert.equal(available('recall_desk_lookup',q,defaults),mode,q)
  }
  for (const q of ['/no-memory '+ask,'不要用工具，'+ask,'请忘记 M1']) {
    assert.ok(!available('recall_desk_lookup',q,defaults))
    assert.ok(!available('recall_desk',q,defaults))
  }
  for(const k of ['save','decision','move','used','pause']) assert.ok(!(k in lookupFields))
  assert.ok(tokens(instruction(defaults,true,true))+tokens(JSON.stringify(lookupFields))<
    (tokens(instruction(defaults))+tokens(JSON.stringify(actionFields)))/2)
  assert.doesNotMatch(instruction(defaults,true,true),/\[\[RD|save|decision/)
})

test('inquiry cannot add observations, change confidence, promote, move, or queue for review',async t=>{
  const d=scenario(t)
  await d.save(first,save)
  const before=d.all()[0]
  for (const q of [ask,'我说我常用木版画了吗？','我常用木版画记录沿途风景，对吗？']){
    const h=d.begin(q)
    const r=await h.call({level:5,query:'M1',decision:3,save:[{same:1,quote:q}],used:[1],move:[{id:1,level:1}]})
    assert.equal(r.queued,0)
    assert.ok(r.items.some(x=>x.user===first))
    assert.equal(h.state.saves.length,0)
    assert.equal(h.state.used.size+h.state.moves.size,0)
    h.finish()
    assert.deepEqual(d.all()[0],before)
    const info=decisionSummary(d.m,ws)
    assert.equal(info.pending,0)
    assert.equal(info.last.status,'skip')
    assert.equal(info.last.via,'read')
    assert.deepEqual(info.last.codes,[0])
  }
  assert.equal(d.count('turns'),4)
  assert.equal(d.m.origins(1).length,1)
  assert.equal(d.count('rd_mentions'),1)
})

test('import preserves question text but does not turn a historical lookup into a claim',t=>{
  const d=scenario(t)
  const q='我上次用什么方式记录风景？'
  d.seed([q,{reply:'我猜是版画。'}])
  assert.ok(raw(d,'T1')[0].text.includes(q))
  assert.equal(d.count('rd_facts'),0)
  assert.equal(d.count('rd_decisions'),0)
})

test('commit rechecks the final user text even if a stale tool already queued a change',async t=>{
  const d=scenario(t)
  await d.save(first,save)
  const before=d.all()[0]
  const h=d.begin(first)
  assert.equal((await h.call({used:[1],move:[{id:1,level:4}],save:[{same:1,quote:first}]})).queued,1)
  h.r.question=ask
  h.finish()
  d.m.flush(true)
  assert.deepEqual(d.all()[0],before)
  assert.equal(d.count('rd_mentions'),1)
  assert.equal(decisionSummary(d.m,ws).last.via,'read')
})

test('mixed utterance saves the assertion only; confirmation still counts',async t=>{
  const d=scenario(t)
  const assertion='我刚刚学会制作铜版画'
  const tail='我以前用过木版吗？'
  const h=d.begin(assertion+'，'+tail)
  const r=await h.call({save:[{...save,quote:assertion},{...save,quote:'我以前用过木版'}]})
  assert.equal(r.queued,1)
  h.finish()
  assert.equal(d.all()[0].body,assertion)
  assert.equal(d.count('rd_mentions'),1)
  const again='对，我确认已学会制作铜版画。'
  await d.save(again,{same:1})
  assert.equal(d.count('rd_mentions'),2)
  assert.ok(d.all()[0].score>80)
  assert.equal(questionEvidence('我也在学编程。我以前在哪儿工作？','我也在学编程。'),false)
  assert.equal(questionEvidence('我也在学编程。我以前在哪儿工作？','我以前在哪儿工作'),true)
  assert.equal(questionEvidence('我喜欢研究为什么天空会变色。','我喜欢研究为什么天空会变色。'),false)
})

test('a hobby alone is not evidence of mastery',async t=>{
  const d=scenario(t)
  await d.save(first,{kind:'skill',brief:'版画老手',score:90})
  assert.equal(d.all()[0].body,first)
  assert.doesNotMatch(d.prompt().text,/老手/)
})

test('a pure lookup neither backfills nor creates a pending row, explicit rescue uses the true origin',async t=>{
  const d=scenario(t)
  d.begin(first).finish()
  const h=d.begin('我以前怎么记录旅途？')
  await h.call({level:5,query:'T1'})
  assert.equal((await h.call({save:[save]})).queued,0)
  h.finish()
  assert.equal(d.count('rd_facts'),0)
  assert.equal(decisionSummary(d.m,ws).pending,1)
  const fill=d.begin('我以前怎么记录旅途？请补记这条。')
  await fill.call({level:5,query:'T1'})
  assert.equal((await fill.call({save:[save]})).queued,1)
  fill.finish()
  assert.equal(d.all().length,1)
  assert.equal(d.m.origins(1)[0].id,1)
  assert.equal(decisionSummary(d.m,ws).pending,0)
})

test('verbatim recall projects user text only and saves tokens, plain conversation remains complete',async t=>{
  const d=scenario(t)
  const q='昨天试了一台古老的柯达相机，冲洗一卷底片花了两小时。'
  d.write(q,{reply:'这是很长的助手回答。'.repeat(80)},['单独的资料'])
  for(const query of ['底片','T1']){
    const h=d.begin('昨天的底片要冲洗多久？请附上我当时说的原话。')
    const r=await h.call({level:5,query})
    assert.ok(JSON.stringify(r.items).includes(q))
    assert.doesNotMatch(JSON.stringify(r.items),/助手回答|助手回复|单独的资料/)
    const full=d.begin('请回查我当时的原话和你的回复。')
    const conversation=await full.call({level:5,query})
    assert.match(JSON.stringify(conversation.items),/助手回答/)
    assert.ok(full.state.spent>h.state.spent+100)
  }
  assert.ok(!userQuoteOnly('你上次给我的原话是什么？'))
  assert.ok(!userQuoteOnly('能不能列出我们双方的原话？'))
})

test('four spelling variants share one read and one local vector lookup',async t=>{
  assert.deepEqual(queryParts('纸张 | PAPER｜paper , 墨水；墨水、铜版 | 书册'),['纸张','PAPER','墨水','铜版'])
  const d=scenario(t,{semantic:true})
  const a='我用松烟墨做过明信片。',b='圆周刻度试验始于惊蛰。'
  d.write(a)
  d.write(b)
  const h=d.begin('我之前做过哪些试验？')
  const {act}=await import('../agent.js')
  const env={ws,workspace:ws,session:{id:'single'},signal:new AbortController().signal}
  let count=0
  const call=args=>act(d.m,args,env,h.state,h.r.question,async()=>{count++;return {vectors:[]}})
  const r=JSON.parse(await call({level:5,query:'印刷|松烟墨|松烟墨|圆周刻度|惊蛰'}))
  assert.equal(count,1)
  assert.equal(h.state.calls,1)
  assert.deepEqual(new Set(r.items.map(x=>x.user)),new Set([a,b]))
  assert.equal(r.items.length,2)
  const before=h.state.spent
  const second=JSON.parse(await call({level:5,query:'印刷|松烟墨|圆周刻度|惊蛰'}))
  assert.deepEqual(second.items,[])
  assert.equal(second.alreadyRead.length,2)
  assert.ok(h.state.spent-before<tokens(JSON.stringify(r)))
})

test('a popular query cannot crowd out all rare alternatives, even under a shared budget',async t=>{
  const d=scenario(t)
  d.write('旧件按星河色卡筛选。')
  for(let i=0;i<90;i++)d.write('油画底料可用亚麻籽油，配方编号为 XP-'+(100+i)+'。')
  const r=readLevel(d.m,{workspace:ws,query:'油画底料 | 星河色卡',session:'next',level:5,remaining:640})
  assert.ok(tokens(r.text)<=640)
  const items=JSON.parse(r.text).items
  assert.ok(items.some(x=>x.id==='T1'))
  assert.ok(items.some(x=>x.user.includes('油画底料')))
  assert.equal(new Set(items.map(x=>x.id)).size,items.length)
})

test('multi-phrase queries preserve hidden and workspace checks',async t=>{
  const d=scenario(t)
  await d.save(first,save)
  d.write('那天给祖母寄了明信片。',{workspace:other})
  d.m.forget(1,ws)
  const h=d.begin('打印的原话是哪一句？')
  const r=await h.call({level:5,query:'M1 | 木版画 | 明信片 | T1'})
  assert.deepEqual(r.items,[])
  assert.equal(h.state.evidence.size,0)
  assert.equal(raw(d,'木版画').length,0)
})

test('duplicate empty reads skip backend work; another query, page, archived turn or user turn still searches',async t=>{
  const d=scenario(t,{semantic:true})
  const {act}=await import('../agent.js')
  let n=0
  const env={ws,workspace:ws,session:{id:'unknown'},signal:new AbortController().signal}
  const invoke=async(h,q,offset=0)=>JSON.parse(await act(d.m,{level:5,query:q,offset},env,h.state,h.r.question,async()=>{n++;return {vectors:[]}}))
  const prompt='我在哪所大学读书？'
  const h=d.begin(prompt)
  const query='大学|院校|校名'
  const first=await invoke(h,query)
  assert.equal(n,1)
  assert.match(first.notice,/没有找到原文/)
  const second=await invoke(h,'大学 | 院校 | 校名')
  assert.equal(n,1)
  assert.match(second.notice,/同轮已查/)
  assert.equal(h.state.spent,tokens(JSON.stringify(first))+tokens(JSON.stringify(second)))
  await invoke(h,'学校|校园')
  assert.equal(n,2)
  await invoke(h,'学校|校园',22)
  assert.equal(n,3)
  await invoke(h,query)
  assert.equal(n,4)
  await invoke(d.begin(prompt),query)
  assert.equal(n,5)
  d.write('我在海石大学读书。')
  assert.ok((await invoke(h,query)).items.some(it=>it.user.includes('海石大学')))
  assert.equal(n,6)
})

test('spelling common to an introductory phrase cannot produce an unrelated confirmation candidate',async t=>{
  const d=scenario(t)
  d.seed('我正在学习木工，今天复习了基础内容。')
  const q='我正在学习 C++ 网络编程，已经写过简单的 TCP 客户端和服务端。'
  const h=d.begin(q)
  const r=await h.call({save:[{kind:'skill',quote:q,score:75,confidence:90,topic:'C++网络编程'}]})
  assert.equal(r.queued,1)
  assert.ok(!r.candidates)
  assert.equal(h.state.spent,h.view.cost)
  const {similar}=await import('../matching.js')
  d.seed('我正在学习摄影构图和相机操作。')
  assert.equal(similar(d.m,ws,{text:'我正在学习吉他弹唱。',kind:'skill'}).length,0)
  assert.equal(similar(d.m,ws,{text:'我正在练习摄影构图。',kind:'skill'}).length,1)
})

test('previous read-only tool results fold without touching a different tool',()=>{
  const events=[
    {type:'tool/call',data:{name:'recall_desk_lookup',callId:'a'}},
    {type:'tool/result',data:{turn:1,message:{toolCallId:'a',content:[{type:'text',text:'{"level":5,"items":[]}'}]}},sourceEventSeqs:[0],surfaceOp:'append'}
  ]
  const added=[]
  const session={eventAt:i=>events[i],surface:{nodes:[1]},append:(...args)=>added.push(args)}
  assert.equal(foldReads(session,2),1)
  assert.equal(added[0][1].message.content[0].text,'[历史回查已收起]')
  events[0].data.name='unrelated'
  assert.equal(foldReads(session,2),0)
})
