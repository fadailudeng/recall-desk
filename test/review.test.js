import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as step} from 'node:timers/promises'
import {ws,other,epoch} from './support.js'
import {scenario} from './scenario.js'
import {reviewService,reviewPage,manualDecision} from '../review.js'
import {decisionSummary} from '../decisions.js'
import {deadline} from '../lifetime.js'
import {manage} from '../panel.js'
import {DAY,tokens} from '../settings.js'

const newFact=(n,quote,extra={})=>({n,quote,decision:1,kind:'preference',score:85,confidence:95,...extra})
const pass=n=>({n,decision:0})
const raw='我喜欢在清晨去海边拍照。'
const more='我早上习惯去海边拍日出。'
const changed='我现在改成傍晚去海边拍照了。'
const pending=(m,workspace=ws)=>decisionSummary(m,workspace).pending
const waitFor=async(service,workspace=ws)=>{
  for (let i=0;i<30 && service.status(workspace).running;i++) await step()
  assert.equal(service.status(workspace).running,false)
}

test('default queue never calls a model; explicit local keep and skip are scoped and do not send data',async t=>{
  const {m,begin,all}=scenario(t,{reviewBatch:2})
  begin(raw).finish()
  begin('这幅画怎么样？').finish()
  begin(more,{workspace:other}).finish()
  let calls=0
  const service=reviewService(m,async()=>{calls++})
  service.notify()
  assert.equal(calls,0)
  assert.equal(reviewPage(m,ws).length,2)
  assert.throws(()=>manualDecision(m,ws,3,1))
  assert.throws(()=>manualDecision(m,ws,1,2))
  assert.equal(manualDecision(m,ws,1,1),true)
  assert.equal(manualDecision(m,ws,2,0),true)
  assert.equal(pending(m),0)
  assert.equal(pending(m,other),1)
  assert.equal(all()[0].body,raw)
  assert.equal(m.origins(all()[0].id)[0].id,1)
  assert.throws(()=>manualDecision(m,ws,1,1))
  assert.equal(calls,0)
})

test('server-side checks cover cloud settings, explicit per-batch confirmation and selection',async t=>{
  const {m,begin}=scenario(t)
  begin(raw).finish()
  begin(more).finish()
  const calls=[]
  const reviews=reviewService(m,async(mode,system,input)=>{calls.push([mode,input]);return '[{"n":1,"decision":0}]'})
  const worker={reviews,notify(){}}
  const rpc=(action,x)=>manage(m,worker,{action,workspace:ws,...x})
  assert.throws(()=>rpc('settings',{value:{reviewMode:'deepseek'}}))
  assert.equal(m.cfg.reviewMode,'manual')
  const ids=rpc('reviewList',{}).items.map(x=>x.id)
  assert.deepEqual(ids,[1,2])
  await assert.rejects(rpc('reviewBatch',{provider:'deepseek',ids}))
  await assert.rejects(rpc('reviewBatch',{provider:'deepseek',ids:[],confirmCloud:true}))
  await assert.rejects(rpc('reviewBatch',{provider:'bad',ids}))
  assert.equal(calls.length,0)
  await rpc('reviewBatch',{provider:'deepseek',ids:[2],confirmCloud:true})
  assert.ok(calls[0][1].includes(more))
  assert.ok(!calls[0][1].includes(raw))
  assert.equal(pending(m),1)
  assert.equal(m.cfg.reviewMode,'manual')
  rpc('settings',{value:{reviewMode:'deepseek'},confirmCloud:true})
  assert.equal(m.cfg.reviewMode,'deepseek')
})

test('opt-in automatic batches wait for the threshold and isolate workspace, imported, private and zero turns',async t=>{
  const {m,begin,seed,all}=scenario(t,{reviewMode:'deepseek',reviewBatch:2})
  seed('我正在学习木雕。')
  const seen=[]
  const svc=reviewService(m,async(mode,system,input)=>{
    seen.push(JSON.parse(input))
    assert.equal(mode,'deepseek')
    return JSON.stringify([newFact(1,raw),pass(2)])
  })
  begin('/no-memory 我的生日').finish()
  const no=begin('今天星期几？')
  no.state.replyCode=0
  no.finish()
  begin(raw).finish()
  begin(more,{workspace:other}).finish()
  svc.notify()
  assert.equal(seen.length,0)
  begin('能不能讲一个故事？').finish()
  m.configure({background:false})
  svc.notify()
  assert.equal(seen.length,0)
  m.configure({background:true})
  svc.notify()
  svc.notify()
  await waitFor(svc)
  assert.equal(seen.length,1)
  assert.deepEqual(seen[0].map(x=>x.text),[raw,'能不能讲一个故事？'])
  assert.equal(pending(m,other),1)
  assert.equal(pending(m),0)
  assert.ok(all().some(x=>x.body===raw))
})

test('a second process cannot claim a pending batch twice and a failed batch needs manual retry',async t=>{
  const {m,begin}=scenario(t,{reviewMode:'deepseek',reviewBatch:2})
  begin(raw).finish()
  begin(more).finish()
  const result=Promise.withResolvers()
  let runs=0
  const svc=reviewService(m,()=>{runs++;return result.promise})
  const otherProcess=reviewService(m,async()=>{runs++;return '[]'})
  svc.notify()
  otherProcess.notify()
  assert.equal(runs,1)
  await assert.rejects(otherProcess.run(ws,{ids:[1],provider:'ollama'}))
  assert.throws(()=>manualDecision(m,ws,1,0))
  result.resolve('格式错误')
  await waitFor(svc)
  assert.equal(svc.status(ws).failed,true)
  svc.notify()
  otherProcess.notify()
  assert.equal(runs,1)
  assert.equal(pending(m),2)
  assert.ok(reviewPage(m,ws).every(r=>r.retry && !r.busy))
  const retry=reviewService(m,async()=>JSON.stringify([pass(1),pass(2)]))
  await retry.run(ws,{ids:[1,2],provider:'ollama'})
  assert.equal(pending(m),0)
})

test('historical time is preserved, ungrounded or ambiguous batch output is ignored',async t=>{
  const {m,begin,tick,all,prompt}=scenario(t)
  const exam='我明天要去参加图形学考试。'
  for (const q of [exam,raw,more,'我不喜欢吃甜食。']) begin(q).finish()
  tick(40*DAY)
  const svc=reviewService(m,async()=>JSON.stringify([
    newFact(1,exam,{kind:'plan',until:'tomorrow'}),pass(2),newFact(2,raw),
    newFact(3,'编造的用户原话。'),newFact(4,'喜欢吃甜食。')]))
  const res=await svc.run(ws,{ids:[1,2,3,4],provider:'ollama'})
  assert.equal(res.handled,1)
  assert.equal(all()[0].valid_until,deadline('tomorrow',epoch))
  assert.equal(pending(m),3)
  assert.equal(prompt().cost,0)
})

test('review can confirm a repeated statement or update a prior decision only with a shown candidate',async t=>{
  const {m,begin,save,all}=scenario(t)
  await save(raw,{kind:'preference',topic:'海边拍照'})
  begin(more).finish()
  let svc=reviewService(m,async(mode,system,input)=>{
    const [row]=JSON.parse(input)
    assert.equal(row.candidates[0].id,1)
    return JSON.stringify([{n:1,decision:3,same:1,quote:more}])
  })
  assert.equal((await svc.run(ws,{ids:[2],provider:'ollama'})).handled,1)
  assert.equal(all().length,1)
  assert.equal(all()[0].observations,2)
  begin(changed).finish()
  svc=reviewService(m,async()=>JSON.stringify([newFact(1,changed,{decision:2,replace:1})]))
  assert.equal((await svc.run(ws,{ids:[3],provider:'ollama'})).handled,1)
  assert.equal(all()[0].body,changed)
  assert.equal(all('retired')[0].body,raw)
  begin('我喜欢在山里跑步。').finish()
  const bad=reviewService(m,async()=>JSON.stringify([newFact(1,'我喜欢在山里跑步。',{decision:2,replace:2})]))
  assert.equal((await bad.run(ws,{ids:[4],provider:'ollama'})).handled,0)
  assert.equal(all()[0].body,changed)
})

test('a concurrent pause, opt-out, or closure prevents stale background writes',async t=>{
  for (const op of ['pause','off','close']) {
    const {m,begin,all}=scenario(t)
    begin(raw).finish()
    const later=Promise.withResolvers()
    const svc=reviewService(m,()=>later.promise)
    const work=svc.run(ws,{provider:'ollama',ids:[1]})
    if (op==='pause') assert.equal(m.forgetByText(ws,'海边拍照'),true)
    if (op==='off') m.configure({automaticMemory:false})
    if (op==='close') svc.close()
    later.resolve(JSON.stringify([newFact(1,raw)]))
    assert.equal((await work).handled,0)
    assert.equal(all().length,0)
    if (op!=='close') assert.equal(reviewPage(m,ws).length,0)
  }
})

test('review respects an input cap even when every reply is long',async t=>{
  const {m,begin}=scenario(t,{reviewBatch:16})
  for(let i=0;i<16;i++) begin('我的第'+i+'次练习。'+'拍照'.repeat(380)).finish()
  const svc=reviewService(m,async(mode,system,input)=>{
    assert.ok(tokens(system)+tokens(input)<=2500)
    return JSON.stringify(JSON.parse(input).map(x=>pass(x.n)))
  })
  const out=await svc.run(ws,{ids:reviewPage(m,ws).map(x=>x.id),provider:'ollama'})
  assert.ok(out.count>0 && out.count<16)
  assert.equal(out.handled,out.count)
  assert.equal(pending(m),16-out.count)
})
