import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture,ws,other } from './support.js'
import { defaults,settings,ceiling,tokens,DAY } from '../settings.js'
import { levelOf,proposal,setLevel } from '../curation.js'
import { overview,readLevel,noteReview } from '../tiers.js'
import { beginReading,createTurn,act } from '../agent.js'
import { available,toolVisibility } from '../tools.js'
import { manage } from '../panel.js'

function model(t,cfg={}) {
  const f=fixture(t,{mode:'agent',...cfg})
  const {m}=f
  let seq=0
  const prompt=(query,session='fresh',previous={})=>overview(m,{query,workspace:ws,session,previous})
  const begin=(question,session='chat'+(++seq),turn=1)=>{
    const reading=prompt(question,session)
    const state=createTurn(turn)
    beginReading(state,reading)
    const env={ws,workspace:ws,session:{id:session},signal:new AbortController().signal}
    const call=async args=>JSON.parse(await act(m,args,env,state,question,async()=>({vectors:[]})))
    const done=()=>m.record(f.row(question,{session,turn,interrupted:state.interrupted}),[],state)
    return {call,done,reading,state}
  }
  const save=async(quote,options={})=>{
    const h=begin(quote)
    const r=await h.call({save:[{quote,score:80,confidence:95,kind:'skill',...options}]})
    h.done()
    return r.queued
  }
  return {...f,prompt,begin,save}
}

test('five increasing allowances, previous configured budget honored even below L1',()=>{
  assert.equal(defaults.mode,'agent')
  const caps=cfg=>[1,2,3,4,5].map(n=>ceiling(cfg,n))
  assert.deepEqual(caps(defaults),[500,1500,3000,6000,10000])
  assert.deepEqual(caps(settings({budget:100})),[100,100,100,100,100])
  assert.deepEqual(caps(settings({budget:0})),[0,0,0,0,0])
  for (const bad of [{level1:1500},{level4:2999},{level3:100},{level1:1},{usesToRise:0},{confidenceFloor:101}]) {
    assert.throws(()=>settings(bad))
  }
})

test('a single tool is available without a keyword. No access on private or prohibited turns; masks are scoped',()=>{
  const hidden=[]
  const agent={session:{header:{}},ctx:{tools:{restrict({deny}){
    hidden.push(deny)
    return ()=>hidden.push('dispose')
  }}}}
  const mask=toolVisibility({})
  for (const q of ['这周六空出来半天，想折腾点有意思的，有啥点子？','两加二等于几？','只回复收到']) {
    assert.equal(available('recall_desk',q,defaults),true)
    assert.equal(available('recall_desk_trace',q,defaults),false)
    mask(agent,q,defaults)
  }
  assert.equal(hidden.length,1)
  assert.equal(hidden[0].length,6)
  assert.ok(hidden[0].includes('recall_desk_lookup'))
  assert.ok(!hidden[0].includes('recall_desk'))
  for (const q of ['/no-memory 今晚我看展览','这轮请不要记住我。','不要用工具','不考虑我的背景给个建议。']) {
    assert.equal(available('recall_desk',q,defaults),false,q)
    mask(agent,q,defaults)
  }
  assert.equal(hidden[1],'dispose')
  assert.equal(hidden[2].length,7)
  mask(agent,'正常对话',defaults)
  assert.equal(hidden[4].length,6)
  mask(agent,'我以前说过什么？',defaults)
  assert.equal(hidden[5],'dispose')
  assert.equal(hidden[6].length,6)
  assert.ok(hidden[6].includes('recall_desk'))
  assert.ok(!hidden[6].includes('recall_desk_lookup'))
})

test('agent mode never invents a durable fact from a high-scoring joke without a model decision',async t=>{
  const {begin,all,count,m,a}=model(t)
  const turn=begin('我是宇宙首富，银行卡里还剩三块五，哈哈哈。')
  turn.done()
  const reply=begin('最近我在玩模型。')
  assert.equal((await reply.call({save:[{quote:'我是职业建筑师。',score:99,confidence:99}]})).queued,0)
  reply.done()
  const interrupted=begin('我目前主要使用油画棒。')
  await interrupted.call({save:[{quote:'我目前主要使用油画棒。',score:98,confidence:95}]})
  interrupted.state.interrupted=true
  interrupted.done()
  assert.equal(count('turns'),3)
  assert.equal(m.flush(true).processed,0)
  assert.deepEqual(all(),[])
  assert.equal(count('rd_facts'),0)
  assert.equal(a.keywords(ws,'宇宙首富').length,1)
})

test('only literal user evidence is accepted and confidence cannot be substituted for importance',async t=>{
  const {save,m,all,prompt}=model(t)
  assert.equal(await save('我随便说说而已。',{score:25}),0)
  assert.equal(await save('我也许想做个拼图。',{score:96,confidence:44}),1)
  await save('我是制版师。',{kind:'profile',brief:'职业是制版师',topic:'职业'})
  await save('我偶尔也会去攀岩。',{score:50})
  m.flush(true)
  assert.equal(all('watch').length,2)
  assert.deepEqual(all().map(x=>x.body),['我是制版师。'])
  assert.equal(all()[0].confidence,95)
  assert.match(prompt('你觉得我适合做点什么？').text,/制版师/)
  assert.doesNotMatch(prompt('周末').text,/拼图/)
  assert.match(prompt('周末').text,/短期 我偶尔也会去攀岩/)
  m.configure({recentClues:false})
  assert.doesNotMatch(prompt('周末').text,/拼图|攀岩/)
})

test('meaning is decided by the same model even for a change with no matching stock keyword',async t=>{
  const {save,all,m,prompt,begin}=model(t)
  await save('我要考研。',{kind:'plan',topic:'毕业去向'})
  const first=all()[0]
  await save('算了，还是直接工作吧，家里负担太重了。',{kind:'decision',topic:'毕业去向',replace:first.id})
  const second=all()[0]
  assert.notEqual(first.id,second.id)
  await save('我决定同时准备秋招和读研，因为想先试一轮面试。',{kind:'decision',replace:second.id,topic:'毕业去向'})
  const last=all()[0]
  assert.equal(all().length,1)
  assert.equal(m.history(last.id,ws).length,3)
  assert.match(prompt('明天呢？').text,/秋招/)
  assert.doesNotMatch(prompt('明天呢？').text,/我要考研|直接工作/)
  const view=begin('我的想法是怎么变的？')
  const l4=await view.call({level:4,query:'M'+last.id})
  const row=l4.items.find(x=>x.id==='M'+last.id)
  assert.equal(row.history.length,3)
  assert.match(row.history[1].text,/家里负担/)
  assert.ok(row.history.every(x=>x.sources.length))
  const detail=await view.call({level:5,query:row.history[1].sources[0]})
  assert.match(detail.items[0].text,/直接工作/)
})

test('transient skills and events use separate slots; identical raw windows are not charged twice',async t=>{
  const {save,begin,prompt,all,m}=model(t)
  await save('我正在学习 C++ 网络编程。',{kind:'skill',score:75,confidence:90})
  await save('我平时用 Blender 制作动画短片。',{kind:'skill',score:62,confidence:88})
  await save('上次渲染一段短片花了三个多小时。',{kind:'event',score:68,confidence:95})
  const view=prompt('这周末做点啥？')
  for(const clue of ['C++','Blender','三个多小时'])assert.ok(view.text.includes(clue))
  assert.equal(all().length,1)
  assert.equal(all('watch').length,2)
  m.configure({confidenceFloor:92})
  assert.doesNotMatch(prompt('这周末做点啥？').text,/Blender/)
  m.configure({confidenceFloor:75})
  const h=begin('我当时怎么说的？')
  const first=await h.call({level:5,query:'M3'})
  const cost=h.state.spent
  const again=await h.call({level:5,query:'M3'})
  assert.ok(first.items[0].user.includes('三个多小时'))
  assert.deepEqual(again.alreadyRead,['T3'])
  assert.deepEqual(again.items,[])
  assert.equal(h.state.raw,1)
  assert.ok(h.state.spent-cost<tokens(JSON.stringify(first)))
  const fresh=await begin('再读').call({level:5,query:'M3'})
  assert.deepEqual(fresh.items,first.items)
})

test('one high-confidence temporary experience is labeled, stays local and expires without promotion',async t=>{
  const {m,save,all,prompt,tick,begin}=model(t,{globalProfile:true})
  const experience='上次渲染一段动画花了三个多小时，中途出去吃饭都不知道电脑上跑完没有。'
  await save('我上周排队等了很久。',{kind:'event',score:67,confidence:95})
  await save(experience,{brief:'外出看不到渲染进度',kind:'event',score:68,confidence:95})
  const id=all('watch').at(-1).id
  assert.equal(all().length,0)
  assert.match(prompt('做点啥？').text,/短期 外出看不到/)
  assert.doesNotMatch(prompt('做点啥？').text,/排队/)
  assert.equal(overview(m,{workspace:other,query:'做点啥？'}).cost,0)
  for (const level of [2,5]) {
    const h=begin('说说原话。')
    const read=await h.call({level,query:'M'+id})
    assert.ok(JSON.stringify(read.items).includes(experience))
    h.done()
  }
  m.configure({recentClues:false})
  assert.equal(prompt('做点啥？').cost,0)
  m.configure({recentClues:true})
  tick(15*DAY)
  assert.equal(prompt('做点啥？').cost,0)
  assert.equal(all().length,0)
  assert.equal(m.expire(),2)
})

test('the first level is stable across wording and lets a model open the original without traversing levels',async t=>{
  const {save,prompt,begin}=model(t)
  await save('我用 C++ 写了 TCP 服务端。',{brief:'C++ 和 TCP',topic:'网络'})
  await save('我用 Blender 做个人短片。',{brief:'动画制作',topic:'Blender'})
  await save('上次渲染花了三个多小时，我出门时不知道有没有渲染完成。',{kind:'event',level:3,brief:'外出看不到渲染进度',topic:'制作困难'})
  const base=prompt('有没有适合我的项目？')
  assert.equal(base.text,prompt('最近想写个小工具练练手，有啥好点子？').text)
  assert.equal(base.text,prompt('冰岛的首都是哪里？').text)
  assert.ok(base.cost<=500)
  assert.match(base.text,/Blender/)
  assert.match(base.text,/C\+\+/)
  assert.match(base.text,/外出看不到/)
  assert.doesNotMatch(base.text,/三个多小时/)
  const h=begin('那段片子具体用了多久？')
  const exact=await h.call({level:5,query:'M3'})
  assert.ok(exact.items.some(x=>x.user?.includes('三个多小时')))
  assert.equal(h.state.calls,1)
  assert.equal(h.state.spent,h.reading.cost+tokens(JSON.stringify(exact)))
})

test('after 750 days the directory points to dormant history without presenting it as a current fact',t=>{
  const {seed,m,tick,prompt,all}=model(t)
  seed('我在学 C++ 网络编程，已经写过 TCP 服务端。','我平时用 Blender 制作动画短片。','上次渲染花了三个多小时。')
  tick(750*DAY)
  const before=all()
  const first=prompt('周末可以做点什么？')
  assert.match(first.text,/历史目录/)
  assert.match(first.text,/c\+\+/i)
  assert.match(first.text,/blender/i)
  assert.match(first.text,/耗时/)
  assert.doesNotMatch(first.text,/三个多小时|已经写过/)
  const detail=readLevel(m,{level:4,workspace:ws,query:first.facts.map(id=>'M'+id).join('，')})
  assert.match(detail.text,/三个多小时/)
  assert.deepEqual(all(),before)
})

test('the allowance is shared by all reads in a turn, and released only for a deeper level or next turn',async t=>{
  const {m,begin}=model(t,{level1:110,level2:285,level3:550,level4:900,budget:1300})
  for(let i=0;i<20;i++)m.add({kind:'skill',text:'实践学习 '+i+' 我在做面向花店的相册。'},{workspace:ws})
  const h=begin('花店怎么做？')
  const responses=await Promise.all(Array.from({length:16},()=>h.call({level:2,query:'花店'})))
  assert.ok(responses.some(x=>x.notice))
  const measured=responses.filter(x=>!!x.items).reduce((n,x)=>n+tokens(JSON.stringify(x)),h.reading.cost)
  assert.equal(measured,h.state.spent)
  assert.ok(measured<=285)
  await h.call({level:4,query:'花店'})
  assert.ok(h.state.spent>measured && h.state.spent<=900)
  assert.ok((await h.call({level:2,query:'花店'})).notice)
  assert.ok((await begin('新问题').call({level:2,query:'花店'})).items.length)
})

test('passive views cost no strength; useful feedback is deduplicated, promotes and later decays',async t=>{
  const {m,begin,prompt,save,all,tick}=model(t,{usesToRise:2,skillDays:3})
  await save('我会用 Python 分析日志。',{level:3})
  const before=all()[0]
  for(let i=0;i<12;i++){
    prompt('你好')
    const turn=begin('聊聊程序')
    await turn.call({level:3,query:'Python'})
    turn.done()
  }
  assert.deepEqual(all()[0],before)
  const depth=()=>levelOf(all()[0],m.cfg,m.clock())
  for (let use=1;use<=2;use++) {
    const turn=begin('这次想清理运行日志。')
    await turn.call({used:[before.id,before.id,9999]})
    await turn.call({used:[before.id]})
    turn.done()
    assert.equal(all()[0].uses,use)
    assert.equal(all()[0].confidence,before.confidence)
    assert.equal(all()[0].observations,before.observations)
  }
  assert.equal(depth(),2)
  tick(4*DAY)
  assert.equal(depth(),3)
  tick(6*DAY)
  assert.equal(depth(),4)
  assert.doesNotMatch(prompt('普通问题').text,/Python/)
  assert.match(readLevel(m,{workspace:ws,level:4,query:'Python'}).text,/Python/)
})

test('capacity pressure permits model review while pinned, permanent and unobserved IDs remain protected',async t=>{
  const {m,save,begin,prompt,all,tick,count}=model(t,{level1:210})
  for(let i=0;i<15;i++) await save('我是专攻版画印刷和研究纸张的独立画家 '+i+'。',{kind:'profile'})
  const before=count('turns')
  const pinned=m.add({text:'置顶的个人偏好。',pinned:true},{workspace:ws})
  const h=begin('行程')
  assert.match(h.reading.text,/已满/)
  const id=h.reading.facts.find(x=>x!==pinned)
  const hidden=all().find(x=>!h.reading.facts.includes(x.id)).id
  noteReview(m,ws,h.reading.review)
  const result=await h.call({move:[{id,level:4},{id:hidden,level:2},{id:pinned,level:3}]})
  assert.equal(result.moves,1)
  assert.equal(result.afterMoves.L1,15)
  assert.equal(result.afterMoves.L4,1)
  h.done()
  assert.equal(m.fact(id).depth,4)
  assert.equal(m.fact(hidden).depth,1)
  assert.equal(m.fact(pinned).pinned,1)
  assert.equal(count('turns'),before+1)
  assert.doesNotMatch(prompt('再来一次').text,/已满/)
  tick(DAY+10)
  assert.match(prompt('再次整理').text,/已满/)
  const inspect=begin('查看原文')
  await inspect.call({level:4,query:'M'+id})
  await inspect.call({move:[{id,level:5}]})
  inspect.done()
  assert.equal(m.fact(id).depth,5)
  assert.doesNotMatch(readLevel(m,{workspace:ws,level:3,query:'M'+id}).text,new RegExp(m.fact(id).body))
  assert.ok(readLevel(m,{workspace:ws,level:5,query:'M'+id}).text.includes(m.fact(id).body))
  assert.ok(!setLevel(m,ws,pinned,5,true))
})

test('agent mode shares only permitted summaries, never origins or scores for another workspace',async t=>{
  const {m,save,prompt,all}=model(t,{globalProfile:true})
  await save('我是剪辑师。',{kind:'profile',brief:'剪辑师',topic:'剪辑工作'})
  const id=all()[0].id
  const foreign=()=>overview(m,{workspace:other,query:'说说我的经历'})
  assert.match(foreign().text,/剪辑师/)
  assert.deepEqual(foreign().facts,[])
  assert.equal(proposal(m,other,'我换工作了。',{quote:'我换工作了。',kind:'decision',score:95,confidence:97,replace:id},new Set([id])),undefined)
  for (let level=2;level<=5;level++){
    assert.doesNotMatch(readLevel(m,{workspace:other,level,query:'M'+id}).text,/剪辑师/)
  }
  m.edit(id,ws,{shared:-1})
  assert.doesNotMatch(foreign().text,/剪辑师/)
  assert.match(prompt('嗨').text,/剪辑师/)
  m.forget(id,ws)
  assert.equal(prompt('嗨').cost,0)
})

test('the fifth level supports paged redacted raw text, explicit breakpoints and arbitrary jumps',t=>{
  const {m,seed}=model(t)
  seed(['看一下这份材料。',{reply:'开头 '+'🌠'.repeat(143)+'密钥=abcdef1234567890 '+'文'.repeat(1000)+' 完毕'}])
  let offset=0,text='',n=0
  do {
    const read=readLevel(m,{workspace:ws,level:5,query:'T1',remaining:390,offset})
    assert.ok(tokens(read.text)<=390)
    const r=JSON.parse(read.text).items[0]
    assert.equal(r.offset,offset)
    text+=r.text
    offset=r.nextOffset
    assert.ok(++n<20)
  } while(offset)
  assert.match(text,/完毕$/)
  assert.doesNotMatch(text,/abcdef|�/)
  assert.equal((text.match(/🌠/gu)||[]).length,143)
  assert.ok(n>1)
})

test('a missed experience can be added only from user evidence just read at L5, linked to the original turn',async t=>{
  const {begin,m,all,write}=model(t)
  const quote='那次等了五个小时，出门看不到打印机进度。'
  const suggestion='可以用工具查看状态。'
  write(quote,{session:'true-origin',reply:suggestion})
  const ask=begin('原话怎么说？也请补记这段经历。')
  const item={quote,kind:'event',score:82,confidence:95}
  assert.equal((await ask.call({save:[item]})).queued,0)
  const r=await ask.call({level:5,query:'T1'})
  assert.match(r.items[0].text,/打印机/)
  assert.equal((await ask.call({save:[{...item,quote:suggestion}]})).queued,0)
  assert.equal((await ask.call({save:[{...item,kind:'decision'}]})).queued,0)
  assert.equal((await ask.call({save:[item]})).queued,1)
  ask.done()
  assert.deepEqual(all().map(f=>f.body),[quote])
  assert.equal(m.origins(all()[0].id)[0].session,'true-origin')
  const later=begin('再说一次。')
  await later.call({level:5,query:'T1'})
  assert.equal((await later.call({save:[item]})).queued,0)
})

test('no retroactive learning from unseen pages or an original suppressed while a tool was running',async t=>{
  const {begin,m,all,write}=model(t,{budget:400})
  const intro='我的乐器是长笛。',end='我最近参加了一场社区演出。'
  write(intro+'说到这里。'.repeat(250)+end,{session:'old'})
  const h=begin('看看资料')
  const item={quote:intro,kind:'skill',score:88,confidence:96}
  const r=await h.call({level:5,query:'T1'})
  assert.ok(r.items[0].nextOffset)
  assert.equal((await h.call({save:[{...item,quote:end}]})).queued,0)
  assert.equal((await h.call({save:[item]})).queued,1)
  assert.ok(m.forgetByText(ws,'长笛'))
  h.done()
  assert.deepEqual(all(),[])
})

test('pausing a visible memory needs a real request, no invented score or model-requested hard deletion',async t=>{
  const {save,begin,prompt,all,m,a}=model(t)
  await save('我正在练习长笛。',{score:99})
  const id=all()[0].id
  for (const q of ['你是不是忘了我会什么？','他忘了 M1。','请你别忘了我还要练习。','帮我写个提醒，避免我忘记练习。']) {
    const h=begin(q)
    const r=await h.call({pause:id})
    assert.match(r.notice,/明确指定/)
    assert.equal(m.fact(id).status,'active')
  }
  const h=begin('能不能把长笛的事忘掉？')
  const r=await h.call({pause:id})
  assert.match(r.notice,/已暂停/)
  assert.equal(m.fact(id).status,'paused')
  assert.doesNotMatch(prompt('我是做什么的？').text,/长笛/)
  assert.equal(a.keywords(ws,'长笛').length,0)
  m.resume(id,ws)
  assert.equal(m.fact(id).status,'active')
  const note={kind:'skill',quote:'我会吹长笛。',confidence:91,score:94}
  for (const bad of [{score:200},{score:'90'},{quote:'我会弹琴。'},{kind:'task'},{replace:'unknown'},{confidence:101}]) {
    assert.equal(proposal(m,ws,note.quote,{...note,...bad},new Set([id])),undefined)
  }
})

test('a background change or pause after tool selection cannot be overwritten by a stale decision',async t=>{
  const {m,begin,save,all}=model(t)
  await save('我计划去自习室。',{kind:'plan'})
  const id=all()[0].id
  const question='改主意了，我要去公园。'
  const h=begin(question)
  assert.equal((await h.call({save:[{kind:'decision',quote:question,confidence:90,score:82,replace:id}]})).queued,1)
  m.forget(id,ws)
  h.done()
  assert.equal(m.fact(id).status,'paused')
  assert.equal(all().length,0)
})

test('reviewing an ambiguous reappearance is local-only, requires deliberate release, and never promotes it',t=>{
  const {m,seed,write,all,prompt,a}=model(t)
  seed('我最喜欢的颜色是黛青蓝。')
  const id=all()[0].id
  m.purge(id,ws,m.previewRemoval(id,ws).version)
  write('明信片采用黛青蓝作为背景。',{session:'postcard'})
  const marker=all('paused')[0]
  assert.equal(marker.speaker,'quarantine')
  const call=(action,opts={})=>manage(m,{}, {workspace:ws,action,id:marker.id,...opts})
  assert.equal(call('load').counts.isolated,1)
  assert.throws(()=>call('inspect',{workspace:other}))
  assert.throws(()=>call('resume'))
  assert.equal(call('inspect').question,'明信片采用黛青蓝作为背景。')
  for (let level=1;level<=5;level++){
    const trace=call('preview',{level,query:'黛青蓝'})
    assert.doesNotMatch(trace.text,/黛青蓝/)
  }
  assert.equal(a.read(ws,'postcard',1,1).length,0)
  call('resume',{confirm:true})
  assert.equal(a.read(ws,'postcard',1,1).length,1)
  assert.equal(prompt('你好').cost,0)
})
