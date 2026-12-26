import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture,ws,epoch } from './support.js'
import { DAY } from '../settings.js'
import { confidence } from '../judgment.js'

test('a delayed batch links the following reason to the right decision, even after changing the instant threshold',t=>{
  const {m,write,all}=fixture(t,{instantScore:99})
  write('我要考研。',{session:'live'})
  write('因为我很想研究图形学。',{session:'live',turn:2})
  write('我不想考研了。',{session:'live',turn:3})
  write('担心房租太高。',{session:'live',turn:4})
  write('我决定暂时同时推进就业和考研。',{session:'live',turn:5})
  write('因为我想试一轮秋招。',{session:'live',turn:6})
  m.flush(true)
  const timeline=m.history(all().find(x=>x.slot==='升学与就业').id,ws)
  assert.deepEqual(timeline.map(x=>x.reasons),[['因为我很想研究图形学。'],['担心房租太高。'],['因为我想试一轮秋招。']])
  assert.deepEqual(timeline.map(x=>x.status),['retired','retired','active'])
})

test('association can be turned off independently from topic and profile recall',t=>{
  const {m,seed,ask}=fixture(t,{association:false})
  seed('我正在学习 C++ 网络编程。','我平时用 Blender 制作动画短片。','上次渲染动画花了三个半小时。')
  const q='有没有什么适合我周末做的小项目？'
  assert.equal(ask(q).cost,0)
  assert.match(ask('Blender 如何用？').text,/Blender/)
  assert.match(ask('我擅长什么？').text,/网络编程/)
  m.configure({association:true})
  assert.match(ask(q).text,/三个半小时/)
})

test('polite filler, a preferred nickname and near-duplicate ordinary questions do not bring irrelevant evidence',t=>{
  const {seed,ask}=fixture(t)
  seed('以后请叫我小秋。','帮我看看这个项目的代码，决定采用第二种方案。',
    '我想知道这次测试的总次数是多少？','我想吃点东西，有什么推荐吗？','帮我看看这个程序的具体问题。')
  for(const q of ['帮我看看北京天气。','我想知道地球的质量是多少？','我想吃点东西，有什么推荐吗？','为什么天空是蓝色的？']) {
    assert.equal(ask(q).cost,0,q)
  }
  assert.match(ask('早安').text,/小秋/)
})

test('a plan can change twice, retaining separate reasons and chronology',t=>{
  const {m,seed,ask,all}=fixture(t)
  seed(['我要考研。',{session:'one'}],
    ['因为我想进一步研究图形学。',{session:'one',turn:2}],
    ['我不想考研了。',{session:'two'}],
    ['主要因为房租上涨了，我担心经济压力。',{session:'two',turn:2}],
    ['我决定暂时同时推进就业和考研。',{session:'three'}],
    ['因为可以先试一轮秋招，再看复习结果。',{session:'three',turn:2}])
  const current=all().find(f=>f.slot==='升学与就业')
  const timeline=m.history(current.id,ws)
  assert.deepEqual(timeline.map(x=>x.status),['retired','retired','active'])
  assert.equal(timeline[0].replaced_by,timeline[1].id)
  assert.equal(timeline[1].replaced_by,current.id)
  assert.match(timeline[0].reasons.join(''),/图形学/)
  assert.match(timeline[1].reasons.join(''),/房租/)
  assert.match(timeline[2].reasons.join(''),/秋招/)
  const now=ask('我现在考研和就业怎么安排？')
  assert.match(now.text,/同时推进/)
  assert.doesNotMatch(now.text,/不想考研了/)
  const detail=ask('之前我在考研和就业之间为什么那么纠结，想法是怎么变的？',now)
  for(const word of ['想法变化','图形学','房租','秋招','同时推进','我不想考研了']) assert.ok(detail.text.includes(word),word)
})

test('revisions are resolved by source date and property, scoped to a named project',t=>{
  const {seed,all,ask}=fixture(t)
  seed(['更正，星海项目归档改用 tar.gz。',{time:epoch-1}],
    ['星海项目决定使用 ZIP 格式。',{time:epoch-1000,note:'星海项目采用 ZIP。'}],
    '松枝项目决定使用 ZIP 格式。','我最喜欢的颜色是蓝色。','更正一下，我最喜欢的颜色是绿色。')
  assert.equal(all().filter(f=>f.slot==='归档格式').length,2)
  assert.equal(all().filter(f=>f.slot==='偏爱颜色').length,1)
  assert.match(ask('星海项目用什么归档格式？').text,/tar\.gz/)
  assert.doesNotMatch(ask('星海项目用什么归档格式？').text,/ZIP/)
  assert.match(ask('松枝项目用什么归档格式？').text,/ZIP/)
  assert.doesNotMatch(ask('我最喜欢的颜色是什么？').text,/颜色是蓝色/)
})

test('importance and confidence differ. Distinct sources strengthen a hypothesis, passive recall does not',t=>{
  const {seed,m,all,ask}=fixture(t)
  seed(['先给一点提示吧。',{session:'p'}],['给点提示再说。',{session:'p',turn:2}])
  const first=all('watch')[0]
  assert.equal(first.observations,1)
  assert.equal(first.confidence,confidence('pattern','inferred',1))
  assert.equal(first.score,70)
  assert.equal(all().length,0)
  seed('让我自己做，给点提示就行。','请给我一点提示。')
  const inference=all()[0]
  assert.equal(inference.state,'inferred')
  assert.equal(inference.observations,3)
  assert.match(ask('请教我如何理解循环').text,/推断/)
  for(let i=0;i<10;i++) ask('请教我如何理解循环')
  assert.deepEqual(m.fact(inference.id),inference)
  for(let i=0;i<7;i++) seed('只给我一点提示就好。')
  const ten=m.fact(inference.id)
  assert.equal(ten.observations,10)
  assert.equal(ten.score,first.score)
  assert.ok(first.confidence<inference.confidence && inference.confidence<ten.confidence && ten.confidence<confidence('user','fact'))
  seed('以后我写代码时，请直接给完整答案。')
  assert.equal(m.fact(inference.id).status,'retired')
  assert.doesNotMatch(ask('教我写一个循环。').text,/可能更偏好/)
})

test('weak statements can decay, repeat in separate sessions, or expire without deleting raw text',t=>{
  const {seed,all,m,tick,ask}=fixture(t)
  const idea='我考虑做一个园艺日历。'
  seed([idea,{session:'a'}],[idea,{session:'a',turn:2}])
  assert.equal(all('watch').length,1)
  assert.equal(all('watch')[0].boosts,0)
  seed(idea,idea)
  const f=all()[0]
  assert.equal(f.boosts,2)
  tick(1000*DAY)
  assert.doesNotMatch(ask('早安').text,/园艺/)
  assert.match(ask('我以前说过园艺日历吗？').text,/园艺/)
  m.wake([f.id],ws)
  assert.ok(m.fact(f.id).activated>f.activated)
})

test('new, unprompted recommendation links different sessions, excludes unrelated topics and honors a teaching preference',t=>{
  const {seed,tick,ask}=fixture(t)
  seed('我正在学习 C++ 网络编程，已经用 TCP 写过简单的客户端和服务端。',
    '我平时用 Blender 制作动画短片。','上次渲染一段短片花了三个多小时，中途出去吃饭都不知道电脑上跑完没有。',
    '以后我练习写代码时，请先给我提示，不要直接给完整代码。','我喜欢深绿色。')
  tick(750*DAY)
  const r=ask('有没有什么适合我周末做的小项目？')
  for(const key of ['C++','网络编程','Blender','动画','三个多小时']) assert.ok(r.text.includes(key),key)
  const unrelated=ask('冰岛的首都是哪里？',r)
  assert.equal(unrelated.cost,0)
  assert.equal(ask('为什么天空是蓝色的？',r).cost,0)
  for(const q of ['我想知道冰岛的首都是哪里？','如何解释天空是蓝的？','我想知道为什么天空是蓝色的。',
      '我想吃点东西，有什么推荐吗？','帮我看看北京天气。','请给小学生推荐一个小项目。',
      '给我朋友推荐一个周末做的小项目，他喜欢园艺。','不考虑我的背景，随便推荐一个小项目。']) {
    assert.equal(ask(q,r).cost,0,q)
  }
  const teaching=ask('epoll 的水平触发和边缘触发有什么区别？我想自己练一下，简短讲讲。')
  assert.match(teaching.text,/分步提示/)
  assert.doesNotMatch(teaching.text,/我正在学习|我练习写代码|已经用 TCP/)
  assert.doesNotMatch(teaching.text,/Blender|三个多小时|深绿色/)
})
