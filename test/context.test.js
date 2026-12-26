import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture,ws,other } from './support.js'
import { tokens,DAY } from '../settings.js'
import { compose,applyContext,slots,SOURCE } from '../context.js'

test('immediately reopening before the scheduled batch sees clear self-statements but not weak candidates or guesses',t=>{
  const {write,ask,m,all}=fixture(t)
  write('我正在学习 C++ 网络编程。',{session:'learn'})
  write('我平时用 Blender 制作动画短片。',{session:'art'})
  write('上次渲染一段短片花了三个多小时。',{session:'render'})
  write('我想试试做园艺日历。')
  write('给我一点提示就好。')
  write('我是园丁。',{workspace:other,session:'elsewhere'})
  const query='有没有什么适合我周末做的小项目？'
  const before=ask(query)
  assert.match(before.text,/待整理/)
  for(const key of ['网络编程','Blender','三个多小时']) assert.ok(before.text.includes(key),key)
  assert.doesNotMatch(before.text,/园艺|园丁|提示/)
  assert.equal(before.facts.length,0)
  assert.ok(before.queued.length>=3)
  assert.equal(all().filter(f=>f.workspace===ws).length,0)
  assert.equal(m.flush().processed,0)
  assert.ok(ask('当时的原文是什么？',before).turns.length>0)
  assert.doesNotMatch(ask(query,{},'learn').text,/网络编程/)
  m.configure({background:false})
  assert.equal(ask(query).cost,0)
  m.flush(true)
  assert.equal(all('watch').length,2)
  const after=ask(query)
  assert.doesNotMatch(after.text,/待整理/)
  assert.equal(after.facts.length,3)
  assert.deepEqual(after.queued,[])
})

function fakeSession() {
  const events=[]
  const nodes=[]
  return {surface:{nodes},eventAt:i=>events[i], events,
    append(type,data,opts={surfaceOp:'append'}) {
      const seq=events.length
      const e={seq,type,data,...opts}
      events.push(e)
      if (e.surfaceOp==='append') nodes.push(seq)
      else {
        const {op,startSeq,endSeq}=e.surfaceOp
        assert.equal(op,'replace')
        assert.equal(startSeq,endSeq)
        assert.equal(events[startSeq].type,'user/message')
        assert.equal(events[startSeq].data.source.kind,SOURCE)
        const i=nodes.indexOf(startSeq)
        assert.ok(i!==-1)
        nodes.splice(i,1,seq)
      }
    },
  }
}

test('a hundred dynamic replacements never touch the real chat or stack context; resume reads the surface',t=>{
  const {seed,m,ask}=fixture(t)
  seed('请记住，晚霞项目的输出格式确定为 PNG。','我平时用 Blender 做模型。')
  let session=fakeSession(),prev
  session.append('user/message',{source:{kind:'other-plugin'},content:'external'})
  const human=[]
  for(let i=0;i<100;i++) {
    const q=['晚霞项目用什么格式？','我做过什么？','继续上次哪个项目？','我会哪些创作工具？'][i%4]
    const user={id:i,source:{kind:'user'},content:q}
    human.push(user)
    const next=ask(q,prev)
    const {decision}=applyContext(session,{kind:'enter',messages:[user]},next)
    for(const message of decision.messages) session.append('user/message',message)
    session.append('assistant/message',{content:'answer'})
    assert.equal(slots(session).length,1)
    const memory=slots(session)[0].data
    assert.equal(memory.content[0].text,next.text)
    assert.equal(tokens(memory.content[0].text),next.cost)
    assert.deepEqual(memory.source.focus,next.focus)
    assert.ok(next.cost<=m.cfg.budget)
    prev=i===35?memory.source:next
  }
  assert.equal(session.surface.nodes.length,202)
  assert.deepEqual(session.surface.nodes.map(i=>session.eventAt(i).data).filter(x=>x.source?.kind==='user'),human)
  m.configure({budget:0})
  const off=ask('我会什么？')
  applyContext(session,{kind:'enter',messages:[]},off)
  assert.equal(slots(session)[0].data.source.cost,0)
  assert.doesNotMatch(slots(session)[0].data.content[0].text,/PNG|Blender/)
  assert.deepEqual(applyContext(fakeSession(),{messages:[]},off).decision.messages,[])
})

test('user-selected budget includes headings, attribution, Unicode, raw evidence and timelines',t=>{
  const {m,ask,seed}=fixture(t)
  seed('我要考研。','我不想考研了。','我决定暂时同时推进就业和考研。')
  for(let i=0;i<70;i++) m.add({text:'我的目标 '+i+'，'+('你好世界🌈 こんにちは café alpha_42! ').repeat(6),kind:'core',pinned:i===1},{workspace:ws})
  for(const budget of [0,1,29,60,90,100,120,130,160,212,256,300,512,999,1000,2020,10000,50000]) {
    m.configure({budget})
    for(const q of ['我之前为什么纠结考研，就业的决定如何变化？','你认识我吗？','推荐一个项目']) {
      const out=ask(q)
      assert.equal(tokens(out.text),out.cost)
      assert.ok(out.cost<=budget,'estimated '+out.cost+' budget '+budget)
      if (budget>500) assert.match(out.text,/目标 1，/)
    }
  }
  m.configure({automaticRecall:false})
  assert.equal(ask('请介绍一下我。').text,'')
})

test('new sessions share only explicitly shared facts. Provenance and traces remain local',t=>{
  const {m,seed}=fixture(t)
  seed('我是古籍修复师。',['我是摄影师。',{workspace:other,session:'photo'}])
  const local=m.sql('SELECT id FROM rd_facts WHERE workspace=?').get(ws).id
  function ask(query) { return compose(m,{query,workspace:other,session:'far'}) }
  assert.doesNotMatch(ask('我是谁？').text,/古籍修复师/)
  m.edit(local,ws,{shared:true})
  const result=ask('我是谁？')
  assert.match(result.text,/古籍修复师/)
  assert.match(result.text,/摄影师/)
  const detail=ask('M'+local+' 的出处是什么？')
  assert.equal(detail.turns.includes(m.origins(local)[0].id),false)
  m.forget(local,ws)
  assert.doesNotMatch(ask('我是谁？').text,/古籍修复师/)
})

test('opt-in personal profile shares real statements across directories, keeps projects, notes and evidence scoped',t=>{
  const {m,seed,write,ask,all}=fixture(t)
  const remote=(q,opts={})=>[q,{workspace:other,...opts}]
  seed(remote('我是职业插画师。',{session:'bio',reply:'该会话的私有信息 BIO-713。'}),
    remote('我平时用 Blender 制作动画短片。'),remote('我正在学习 C++ 网络编程。'),
    remote('月季项目已确认输出采用 PNG。'),remote('我的手机号是 13900000000。'),
    remote('请记住，我的住址是北岸小镇。'),remote('好。',{note:'我是一名制片人。'}))
  const query='你知道我是做什么的吗？'
  assert.equal(ask(query).cost,0)
  m.configure({globalProfile:true})
  const shared=ask(query)
  assert.match(shared.text,/插画师/)
  assert.match(shared.text,/C\+\+/)
  assert.match(shared.text,/Blender/)
  assert.doesNotMatch(shared.text,/月季|北岸|1390|制片人|BIO-713/)
  assert.equal(ask('月季项目的格式是什么？').cost,0)
  assert.equal(ask('我的个人经历当时是怎么说的？',shared).turns.length,0)
  const person=all().find(f=>f.body.includes('插画师'))
  const art=all().find(f=>f.body.includes('Blender'))
  m.edit(person.id,other,{shared:-1})
  assert.doesNotMatch(ask(query).text,/插画师/)
  m.forget(art.id,other)
  assert.doesNotMatch(ask(query).text,/Blender/)
  write(...remote('上次渲染动画花了三个半小时。'))
  const next=ask('有没有适合我周末做的小项目？')
  assert.match(next.text,/三个半小时/)
  assert.deepEqual(next.queued,[])
  m.configure({globalProfile:false})
  assert.equal(ask(query).cost,0)
})

test('a recent personal correction overrides a shared older decision without changing either source',t=>{
  const {m,seed,ask}=fixture(t,{globalProfile:true})
  seed(['我要考研。',{workspace:other}],'我不想考研了。')
  assert.doesNotMatch(ask('我现在还想考研吗？').text,/我要考研/)
  seed(['我决定暂时同时推进就业和考研。',{workspace:other}])
  const result=ask('我现在怎么安排就业和考研？')
  assert.match(result.text,/同时推进/)
  assert.doesNotMatch(result.text,/不想考研/)
  assert.equal(m.sql("SELECT count(*) AS n FROM rd_facts WHERE workspace=? AND status='active'").get(ws).n,1)
})

test('a pinned or permanent entry survives decay. Related dormant facts are retrieved without self-reinforcement',t=>{
  const {m,tick,ask}=fixture(t)
  const pin=m.add({text:'露台代号鸣沙。',pinned:true},{workspace:ws})
  m.add({text:'我是清漆修复师。',permanent:true},{workspace:ws})
  const dormant=m.add({text:'我曾经做过釉彩展览。',kind:'skill'},{workspace:ws})
  tick(DAY*2000)
  const old=m.fact(dormant)
  const greeting=ask('早安')
  assert.match(greeting.text,/鸣沙/)
  assert.match(greeting.text,/清漆修复师/)
  assert.doesNotMatch(greeting.text,/釉彩展览/)
  const exact=ask('我还做过釉彩展览吗？')
  assert.match(exact.text,/釉彩展览/)
  assert.deepEqual(m.fact(dormant),old)
  m.edit(pin,ws,{pinned:false})
  m.configure({decay:false})
  assert.match(ask('早安').text,/釉彩展览/)
})

test('a deictic project continuation uses the most recent conversation; a named alias overrides it',t=>{
  const {m,seed,ask}=fixture(t)
  m.saveProject({workspace:ws,name:'长风',aliases:['Windy'],goal:'开源照片管理',location:'D:/photos'})
  seed('长风项目已经完成导入流程。','芦苇项目已实现筛选功能。')
  const recent=ask('继续上次那个项目')
  assert.equal(recent.project,'芦苇')
  assert.match(recent.text,/筛选/)
  const back=ask('继续 Windy 的进度',recent)
  assert.equal(back.project,'长风')
  assert.match(back.text,/导入/)
  assert.match(back.text,/D:\/photos/)
  assert.doesNotMatch(back.text,/芦苇/)
})
