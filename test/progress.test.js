import test from 'node:test'
import assert from 'node:assert/strict'
import {ws,other} from './support.js'
import {scenario} from './scenario.js'
import {mentionStats} from '../matching.js'
import {DAY,tokens,ceiling} from '../settings.js'
import {trace} from '../retrieval.js'
import {foldReads} from '../agent.js'

const topic='短片渲染进度'
const problem='我上次做短片，出去吃饭时看不到渲染进度。'
const plan='我打算试试装一个手机推送工具，还没动手。'
const working='我在给渲染器接推送接口，正在查手机不响的原因。'
const solved='渲染通知问题解决了，实测通过，手机已经收到完成通知了。'
const relapse='更新渲染器以后，手机又收不到渲染完成通知了。'

test('unresolved → proposed → in progress → resolved → reopened with independent history and sources',async t=>{
  const {m,save,begin,all,prompt,read,panel}=scenario(t)
  await save(problem,{phase:'open',topic})
  assert.match(prompt().text,/未解决/)
  await save(plan,{phase:'resolved',same:'M1',topic})
  assert.match(prompt().text,/已有方案/)
  assert.equal(all()[0].phase,'planned')
  await save(working,{phase:'working',same:2,topic})
  assert.match(prompt().text,/解决中/)
  assert.equal(all()[0].phase,'working')
  await save(solved,{phase:'resolved',same:3,topic})
  assert.equal(prompt().cost,0)
  assert.equal(all().length,1)
  assert.equal(all('retired').length,3)
  assert.equal(panel({status:'resolved'}).total,1)
  assert.equal(panel({status:'open'}).total,0)
  const row=read(4,'M4').items[0]
  assert.equal(row.status,'已解决')
  assert.deepEqual([row.mentions,row.occurrences],[4,1])
  assert.deepEqual(row.history.map(s=>s.text),[problem,plan,working,solved])
  assert.deepEqual(row.history.flatMap(s=>s.sources),['T1','T2','T3','T4'])
  assert.equal(read(4,'出去吃饭').items[0].id,'M4')
  assert.match(read(5,'T1').items[0].status,/已解决/)
  assert.match(read(5,'T2').items[0].text,/还没动手/)
  assert.deepEqual(trace(m,{workspace:ws,query:'出去吃饭 渲染进度',automatic:true}).ids,[])
  assert.equal(prompt().cost,0)
  // M4 was not injected. A bare guess may not reopen it.
  const h=begin(relapse)
  assert.equal((await h.submit({same:'M4',phase:'reopened',topic})).queued,0)
  const offer=await h.submit({phase:'open',topic})
  assert.equal(offer.candidates[0].options[0].phase,'已解决')
  assert.equal((await h.call({save:[{n:1,same:4}]})).queued,1)
  h.finish()
  assert.equal(all()[0].phase,'reopened')
  assert.match(prompt().text,/再次出现/)
  assert.doesNotMatch(prompt().text,/实测通过/)
  assert.equal(m.history(5,ws).length,5)
  assert.equal(panel({action:'history',id:5}).length,5)
  assert.deepEqual([panel().facts[0].mentions,panel().facts[0].occurrences],[5,2])
})

test('a low-scored but credible solution attaches to a temporary problem without inventing a durable plan',async t=>{
  const {m,all,save,prompt,read}=scenario(t)
  await save(problem,{score:55,topic})
  assert.equal((await save(plan,{same:1,score:55,phase:'planned',kind:'plan',topic})).queued,1)
  assert.equal(all('watch').length,1)
  assert.equal(all('watch')[0].score,55)
  assert.equal(all().length,0)
  assert.match(prompt().text,/短期 已有方案/)
  assert.equal(m.history(2,ws).length,2)
  await save(solved,{score:75,same:2,phase:'resolved',topic})
  assert.equal(all('watch').length,0)
  assert.equal(all('retired').length,2)
  assert.equal(read(4,'M3').items[0].history.length,3)
  assert.equal(prompt().cost,0)
})

test('progress inherits a known issue’s priority, but an untrusted claim cannot retire it or a pinned item',async t=>{
  const {m,save,all}=scenario(t)
  await save(problem,{score:86,phase:'open',topic})
  assert.equal((await save(solved,{same:1,confidence:50,phase:'resolved'})).queued,0)
  assert.equal(all()[0].phase,'open')
  m.edit(1,ws,{pinned:true})
  assert.equal((await save(plan,{phase:'planned',same:1})).queued,0)
  m.edit(1,ws,{pinned:false})
  await save(plan,{same:1,score:52,phase:'planned',topic})
  assert.equal(all().length,1)
  assert.equal(all()[0].score,86)
  assert.equal(all()[0].phase,'planned')
})

test('a common topic alone cannot merge or close two independent issues',async t=>{
  const {save,all,begin,prompt}=scenario(t)
  await save(problem,{phase:'open',topic})
  const second=begin('我渲染短片时硬盘空间不足。')
  const offer=await second.submit({phase:'open',topic})
  assert.equal(offer.candidates[0].options[0].id,1)
  second.finish()
  assert.equal(all().length,2)
  const third=begin('清理磁盘以后空间问题解决了。')
  const manual=await third.submit({phase:'resolved',topic})
  assert.equal(manual.candidates[0].options.length,2)
  assert.equal((await third.call({save:[{n:1,same:2}]})).queued,1)
  third.finish()
  assert.equal(all().length,2)
  assert.match(prompt().text,/吃饭/)
  assert.doesNotMatch(prompt().text,/硬盘空间|清理磁盘/)
})

test('model can choose a semantic candidate with no shared words, then the new phrasing hits the local hash',async t=>{
  const {m,save,begin,all,read}=scenario(t,{semantic:true})
  await save('我的狗叫小桔子。',{kind:'profile',topic:'宠物名字'})
  const text='Orange is the name of my puppy.'
  const h=begin(text,{},async(scope,content,exclude,signal,enabled,timeout)=>{
    assert.equal(scope,ws)
    assert.ok(enabled && timeout<=1500 && !signal.aborted)
    assert.ok(content.includes('Orange'))
    return {vectors:[1]}
  })
  const receipt=await h.submit({kind:'profile',topic:'Dog name'})
  const group=receipt.candidates[0]
  assert.deepEqual(group.options.map(x=>x.id),[1])
  assert.equal(h.state.spent,h.view.cost+tokens(JSON.stringify(receipt)))
  assert.ok(h.state.spent<=ceiling(m.cfg,2))
  assert.equal((await h.call({save:[{n:1,same:1}]})).queued,1)
  assert.equal((await h.call({save:[{n:1,same:1}]})).queued,0)
  h.finish()
  const next=begin(text,{},async()=>{throw Error('Exact aliases should be local')})
  assert.equal((await next.submit({kind:'profile'})).queued,1)
  next.finish()
  assert.equal(all().length,1)
  assert.equal(all()[0].observations,3)
  assert.equal(read(4,'M1').items[0].mentions,3)
  assert.match(read(5,'T2').items[0].text,/Orange/)
})

test('candidate shortlist never exceeds three and confirmations require that exact shortlist and revision',async t=>{
  const {save,m,begin,all}=scenario(t)
  for(let i=1;i<=7;i++) await save('第'+i+'个短片的项目进展。',{topic,separate:true})
  const h=begin('最近剪辑另一个项目的宣传片。')
  const reply=await h.submit({topic})
  const options=reply.candidates[0].options
  assert.equal(options.length,3)
  const outside=all().find(f=>!options.some(x=>x.id===f.id))
  assert.equal((await h.call({save:[{n:1,same:outside.id}]})).queued,0)
  const id=options[0].id
  m.edit(id,ws,{text:'已由用户改为另一段记录。'})
  assert.equal((await h.call({save:[{n:1,same:id}]})).queued,0)
  assert.equal((await h.call({save:[{n:1,same:options[1].id,replace:options[2].id}]})).queued,0)
  assert.equal(m.fact(outside.id).observations,1)
})

test('disabled reading, small budget, a hidden item and cross-project or cross-workspace hits cannot expose old text',async t=>{
  const {m,save,begin}=scenario(t,{semantic:true})
  await save(problem,{topic,project:'灯塔'})
  await save(working,{topic},{workspace:other})
  await save('渲染后我准备发给同事。',{topic})
  m.forget(3,ws)
  const mocked=async()=>({vectors:[1,2,3]})
  for(const cfg of [{},{budget:32},{budget:0},{budget:800,automaticRecall:false}]) {
    m.configure(cfg)
    const h=begin('我准备给短片写一首曲子。',{},mocked)
    const res=await h.submit({topic})
    assert.ok(!res.candidates)
    assert.ok(!h.state.reviews.size)
    assert.equal((await h.call({save:[{n:1,same:2}]})).queued,0)
  }
})

test('alias, identical input, repetition and new-event counts are independent and privacy applies to all',async t=>{
  const {m,all,prompt,panel,begin,save,count,read}=scenario(t)
  const sentences=['每次出门我都不知道电脑上的渲染有没有跑完。','出去吃饭时我又没法看渲染进度了。',
    '离开宿舍后，我完全不清楚动画渲完了没。','又得跑回电脑旁看短片有没有渲完，真麻烦。',
    '希望我不在电脑旁时，也能知道渲染结束了没有。']
  const args={topic:'渲染状态',brief:'出门看不到渲染进度',score:55}
  for (const q of sentences) await save(q,args)
  const [f]=all()
  assert.equal(all().length,1)
  assert.deepEqual([f.score,f.boosts,f.observations],[95,4,5])
  assert.deepEqual({...mentionStats(m,1)},{mentions:5,occurrences:1})
  assert.equal(count('turns'),5)
  assert.equal(new Set(m.sql('SELECT word_key FROM rd_mentions').all().map(x=>x.word_key)).size,5)
  assert.ok(!f.word_key.includes('渲染'))
  assert.equal(panel().facts[0].mentions,5)
  assert.equal(panel({action:'history',id:1})[0].evidence.length,5)
  const h=begin('是同一次外出，并没有又遇到。')
  await h.submit({same:1,newEvent:true})
  h.finish()
  assert.equal(mentionStats(m,1).occurrences,1)
  await save('今天第二次遇到了这个情况。',{same:1,newEvent:true})
  assert.equal(mentionStats(m,1).occurrences,2)
  assert.equal(read(4,'M1').items[0].mentions,7)
  m.forget(1,ws)
  assert.equal(prompt().cost,0)
  assert.equal(read(5,'T2').items.length,0)
  m.resume(1,ws)
  assert.equal(mentionStats(m,1).mentions,7)
  const plan=m.previewRemoval(1,ws)
  assert.equal(plan.turns,7)
  m.purge(1,ws,plan.version)
  assert.equal(count('rd_mentions'),0)
  assert.equal(count('rd_origins'),0)
  assert.equal(count('rd_fact_index'),0)
  assert.equal((await save(sentences[3],args)).queued,0)
  assert.equal(prompt().cost,0)
  assert.equal(read(5,'出去吃饭时我又没法看渲染进度了').items.length,0)
})

test('many mentions in one chat do not inflate confidence or prevent watch expiration',async t=>{
  const {m,save,all,tick,prompt}=scenario(t)
  for (let i=0;i<5;i++) await save(problem,{score:55,topic},{session:'one',turn:i+1})
  assert.equal(all('watch')[0].observations,1)
  assert.equal(all('watch')[0].score,55)
  assert.deepEqual({...mentionStats(m,1)},{mentions:5,occurrences:1})
  tick(15*DAY)
  m.expire()
  assert.equal(prompt().cost,0)
})

test('a full identical statement can reinforce a unique old record without another model write',async t=>{
  const {begin,save,all,m,prompt}=scenario(t)
  await save(problem,{score:55,phase:'open',topic})
  for (let i=0;i<4;i++) begin(problem).finish()
  assert.deepEqual([...all()].map(f=>[f.score,f.observations]),[[95,5]])
  assert.deepEqual({...mentionStats(m,1)},{mentions:5,occurrences:1})
  assert.match(prompt().text,/未解决/)
  begin('上次我走开的时候没法看电脑了。').finish()
  begin('举个例子，'+problem).finish()
  begin(problem,{workspace:other}).finish()
  assert.equal(mentionStats(m,1).mentions,5)
  m.configure({reinforce:false})
  begin(problem).finish()
  assert.equal(mentionStats(m,1).mentions,5)
})

test('unconfirmed, timed, ambiguous or completed statements are not auto-linked',async t=>{
  const {begin,save,m,tick}=scenario(t)
  await save(problem,{separate:true})
  await save(problem,{separate:true})
  begin(problem).finish()
  assert.equal(mentionStats(m,1).mentions,1)
  assert.equal(mentionStats(m,2).mentions,1)
  await save(plan,{until:'today'})
  tick(3*DAY)
  begin(plan).finish()
  assert.equal(mentionStats(m,3).mentions,1)
  await save(solved,{phase:'resolved'})
  begin(solved).finish()
  assert.equal(mentionStats(m,4).mentions,1)
})

test('short continuation inherits trusted fields and original deadline but requires the actual user quote',async t=>{
  const {save,begin,m,all,prompt}=scenario(t)
  await save(problem,{topic,phase:'open',until:'this_month',score:84})
  const h=begin(plan)
  assert.equal((await h.call({save:[{same:1,phase:'planned'}]})).queued,0)
  assert.equal((await h.call({save:[{same:1,phase:'resolved',quote:solved}]})).queued,0)
  assert.equal((await h.call({save:[{same:1,phase:'planned',quote:plan}]})).queued,1)
  h.finish()
  assert.equal(all().length,1)
  assert.equal(m.fact(2).score,84)
  assert.equal(m.fact(2).valid_until,m.fact(1).valid_until)
  assert.match(prompt().text,/已有方案/)
  const seen=begin('还是上次说的那个推送工具。')
  assert.equal((await seen.call({save:[{same:2,quote:seen.r.question}]})).queued,1)
  seen.finish()
  assert.equal(mentionStats(m,2).mentions,2)
  assert.equal(all()[0].phase,'planned')
})

test('a dormant resolved observation can be explicitly reopened after the watch period',async t=>{
  const {begin,save,tick,prompt,m,read}=scenario(t)
  await save(problem,{score:51,topic,phase:'open'})
  await save(solved,{same:1,score:60,topic,phase:'resolved'})
  assert.match(read(5,'T1').items[0].status,/已解决/)
  assert.deepEqual(trace(m,{workspace:ws,query:'短片 渲染进度',automatic:true}).ids,[])
  tick(60*DAY)
  m.expire()
  assert.equal(prompt().cost,0)
  assert.match(read(4,'M2').items[0].status,/已解决/)
  const turn=begin(relapse)
  await turn.call({level:4,query:'M2'})
  assert.equal((await turn.call({save:[{same:2,quote:relapse,phase:'reopened'}]})).queued,1)
  turn.finish()
  assert.match(prompt().text,/再次出现/)
  assert.equal(m.history(3,ws).length,3)
})

test('an expired observation preserves a multi-stage history without surfacing an obsolete problem',async t=>{
  const {begin,save,tick,prompt,m,read,all}=scenario(t)
  await save(problem,{score:77,topic})
  m.configure({persistentScore:90})
  const h=begin(plan)
  assert.equal((await h.submit({score:60,topic,phase:'planned',same:1})).queued,1)
  h.finish()
  assert.equal(all().length,0)
  assert.equal(all('watch').length,1)
  assert.match(prompt().text,/已有方案/)
  tick(15*DAY)
  m.expire()
  assert.equal(all('retired').length,2)
  assert.equal(prompt().cost,0)
  assert.equal(read(4,'M2').items[0].history.length,2)
  assert.deepEqual(trace(m,{workspace:ws,query:'短片 渲染进度',automatic:true}).ids,[])
})

test('a candidate receipt is folded on the following turn like other memory reads',()=>{
  const events=[null,
    {type:'tool/call',data:{name:'recall_desk',callId:'x'}},
    {type:'tool/result',surfaceOp:'append',sourceEventSeqs:[1],data:{turn:1,message:{toolCallId:'x',content:[{type:'text',text:'{"candidates":[{"summary":"hello"}]}'}]}}}]
  const changes=[]
  const session={eventAt:i=>events[i],surface:{nodes:[2]},append:(...args)=>changes.push(args)}
  assert.equal(foldReads(session,1),0)
  assert.equal(foldReads(session,2),1)
  assert.ok(!JSON.stringify(changes).includes('hello'))
})
