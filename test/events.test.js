import test from 'node:test'
import assert from 'node:assert/strict'
import {scenario} from './scenario.js'
import {ws} from './support.js'
import {eventFields} from '../events.js'
import {issueStats,mentionList} from '../matching.js'
import {decisionSummary} from '../decisions.js'

const first='我今天导出短片时，软件一共崩溃了五次。'
test('the per-event classification and the recording code have separate meanings',async t=>{
  const d=scenario(t)
  const receipt=await d.save(first,{phase:'open',eventType:1,eventCount:5})
  assert.equal(receipt.decision,1)
  assert.deepEqual(receipt.events,[{n:1,eventType:1,eventCount:5}])
  assert.deepEqual({...issueStats(d.m,d.all()[0])},{mentions:1,occurrences:5})
  assert.equal(d.panel().facts[0].hasTimeline,true)
  assert.equal(d.read(4,'M1').items[0].evidence[0].eventCount,5)
  await d.save('我复述的是刚才的五次。',{same:1,eventType:0})
  const again=await d.save('同一件事今天又发生了两次。',{same:1,eventType:1,eventCount:2})
  assert.equal(again.decision,3)
  assert.equal(again.events[0].eventType,1)
  await d.save('我准备换个驱动。',{same:1,phase:'planned',eventType:2})
  assert.deepEqual({...issueStats(d.m,d.all()[0])},{mentions:4,occurrences:7})
  assert.deepEqual(mentionList(d.m,1).map(e=>e.eventCount),[5,0,2])
  assert.equal(mentionList(d.m,2)[0].eventType,2)
  assert.equal(d.panel().facts.find(x=>x.id===2).occurrences,7)
})

test('an uncertain quote stays in the archive without a new observation or automatic review',async t=>{
  const d=scenario(t)
  await d.save(first,{phase:'open',eventType:1,eventCount:5})
  const before=d.all()[0]
  const q='我不确定是不是又发生了一次。'
  const h=d.begin(q)
  const r=await h.call({save:[{eventType:3,quote:q,same:1}],used:[1],move:[{id:1,level:4}]})
  assert.equal(r.eventPending,true)
  assert.equal(r.queued,0)
  h.finish()
  assert.deepEqual(d.all()[0],before)
  assert.equal(d.count('rd_mentions'),1)
  assert.equal(d.count('turns'),2)
  assert.equal(decisionSummary(d.m,ws).last.status,'uncertain')
  assert.equal(decisionSummary(d.m,ws).pending,0)
  assert.match(d.read(5,'T2').items[0].status,/待确认/)
})

test('missing flags remain backward compatible; invalid counts are never accepted',async t=>{
  assert.deepEqual(eventFields({newEvent:true}),{eventType:1,eventCount:1})
  assert.deepEqual(eventFields({newEvent:false}),{eventType:0,eventCount:0})
  assert.equal(eventFields({eventType:1,eventCount:4}).eventCount,4)
  assert.equal(eventFields({eventType:2},{eventType:1,eventCount:4}).eventCount,0)
  for(const x of [{eventType:'1'},{eventType:4},{eventType:1,eventCount:0},{eventType:1,eventCount:-2},
    {eventType:1,eventCount:1.5},{eventType:1,eventCount:2147483648},{eventCount:3},
    {eventType:2,eventCount:2},{eventType:0,newEvent:true},{eventType:3,eventCount:1}]) {
    assert.equal(eventFields(x),null)
  }
  const d=scenario(t)
  await d.save(first,{eventType:1,eventCount:5})
  await d.save('同一件事今天又发生了一次。',{same:1,newEvent:true})
  assert.equal(issueStats(d.m,d.all()[0]).occurrences,6)
})
