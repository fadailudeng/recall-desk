import test from 'node:test'
import assert from 'node:assert/strict'
import {ws,other,epoch} from './support.js'
import {scenario} from './scenario.js'
import {DAY} from '../settings.js'
import {deadline,validity,proposedPhase,localDay,localMinute} from '../lifetime.js'
import {levelOf,projectedCounts} from '../curation.js'
import {trace} from '../retrieval.js'

test('calendar uses source-local inclusive dates and exclusive instants across month/year boundaries',()=>{
  const start=new Date(2024,1,28,23,55).getTime()
  for (const term of ['tomorrow','明天','this_month','2024-02-29']) {
    assert.equal(localMinute(deadline(term,start)),'2024-03-01T00:00')
  }
  assert.equal(localDay(deadline('day_after_tomorrow',start)),'2024-03-02')
  assert.equal(localDay(deadline('this_week',start)),'2024-03-04')
  assert.equal(localDay(deadline('next_week',start)),'2024-03-11')
  assert.equal(localDay(deadline('next_month',new Date(2024,11,31).getTime())),'2025-02-01')
  assert.equal(localDay(deadline('this_year',start)),'2025-01-01')
  assert.equal(deadline('2024-02-29T10:30:00+08:00',start),Date.UTC(2024,1,29,2,30))
  assert.equal(deadline('2024-02-29 10:30',start),new Date(2024,1,29,10,30).getTime())
  for (const value of ['2025-02-29','2025-06-31','2024-06-27T25:00','never','constructor',true,123,{}]) {
    assert.throws(()=>deadline(value,start),RangeError)
  }
})

test('validity corrects stale relative dates while a habit or past anecdote stays undated',()=>{
  const at=new Date(2026,11,31,19).getTime()
  for (const value of [undefined,'today','2020-01-01','tomorrow']) {
    assert.equal(localMinute(validity('我明天上午有图形学考试。','plan',value,at)),'2027-01-02T00:00')
  }
  assert.equal(localMinute(validity('我明天考试。','plan','2027-01-01T12:00',at)),'2027-01-01T12:00')
  for (const s of ['我每周都会复习今天的内容。','从明天开始长期练习。','我今天已经参加了笔试。']) {
    assert.equal(validity(s,'plan',null,at),null)
  }
  assert.equal(validity('今年我打算长期更新作品集。','plan','none',at),null)
})

test('expired memory leaves all automatic paths, even when shared and pinned, yet L4 and L5 preserve evidence',async t=>{
  const {m,prompt,save,all,tick,read,ask,panel}=scenario(t,{globalProfile:true})
  const q='我明天上午要参加图形学考试。'
  await save(q,{kind:'plan',topic:'考试',until:'tomorrow',brief:'明天参加图形学考试'})
  const original=all()[0]
  const end=original.valid_until
  assert.ok(end>m.clock())
  assert.equal(end,deadline('tomorrow',epoch))
  m.edit(original.id,ws,{pinned:true,permanent:true,shared:true})
  assert.ok(prompt().text.includes(localDay(end-1)))
  assert.doesNotMatch(prompt().text,/明天/)
  assert.match(prompt('有什么计划',other).text,/图形学/)
  tick(end-m.clock()-1)
  assert.match(prompt().text,/图形学/)
  tick(1)
  const before=m.fact(original.id).activated
  assert.equal(levelOf(m.fact(original.id),m.cfg,m.clock()),4)
  assert.equal(projectedCounts(m,ws).L1,0)
  assert.equal(panel({status:'expired'}).total,1)
  assert.equal(panel({status:'active'}).total,0)
  assert.equal(panel().counts.expired,1)
  assert.equal(prompt().cost,0)
  assert.equal(prompt('考试',other).cost,0)
  assert.deepEqual(m.sharedProfile(other),[])
  assert.doesNotMatch(ask('图形学考试具体是哪天？').text,/图形学/)
  assert.equal(trace(m,{workspace:ws,query:'图形学考试',facts:[original.id],automatic:true}).evidence.length,0)
  const detail=read(4,'图形学考试').items[0]
  assert.match(detail.status,/已过期/)
  assert.match(detail.text,/图形学/)
  for (const term of [detail.sources[0],detail.id,'图形学考试']) {
    const raw=read(5,term).items[0]
    assert.ok((raw.text||raw.user).includes(q))
    assert.match(raw.status,/已过期/)
  }
  m.wake([original.id],ws)
  assert.equal(m.fact(original.id).activated,before)
  assert.equal(prompt().text,'')
})

test('a time-bound observation outlives the independent watch timer only as searchable history',async t=>{
  const {m,save,tick,prompt,all,read}=scenario(t)
  const text='这周我得临时改到南门值班。'
  await save(text,{score:55,until:'this_week'})
  assert.equal(all('watch').length,1)
  tick(30*DAY)
  m.expire()
  assert.equal(prompt().cost,0)
  assert.match(read(4,'南门值班').items[0].status,/已过期/)
  assert.match(read(5,'南门值班').items[0].user,/南门值班/)
})

test('same relative sentence on two dates makes two plans without reactivating an old one',async t=>{
  const {save,tick,all,prompt,read}=scenario(t)
  const q='我明天有一场插画面试。'
  await save(q,{kind:'plan',until:'tomorrow'})
  tick(8*DAY)
  await save(q,{kind:'plan',until:'tomorrow'})
  assert.equal(all().length,2)
  const [a,b]=all()
  assert.notEqual(a.valid_until,b.valid_until)
  assert.deepEqual(prompt().facts,[b.id])
  assert.match(read(4,'M'+a.id).items[0].status,/已过期/)
})

test('backfilling a sentence from L5 uses the time of the source, never the time of retrieval',async t=>{
  const {write,begin,all,prompt,tick}=scenario(t)
  const q='我明天要去参加声乐考试。'
  const {id}=write(q)
  tick(35*DAY)
  const request=begin('以前那次声乐考试我说过什么？请补记当时的日程。')
  await request.call({level:5,query:'T'+id})
  assert.equal((await request.submit({quote:q,until:'tomorrow'})).queued,1)
  request.finish()
  assert.equal(all()[0].valid_until,deadline('tomorrow',epoch))
  assert.equal(prompt().cost,0)
})

test('panel can set, clear and filter exact cutoffs and phases without reactivating old plans on unrelated edits',()=>{
  const {panel,prompt,m}=scenario(null)
  try {
    const id=panel({action:'create',value:{text:'资料同步到移动硬盘。',phase:'working',until:'2020-01-01T10:30'}})
    const card=panel({status:'expired'}).facts[0]
    assert.equal(card.untilLocal,'2020-01-01T10:30')
    assert.equal(card.phase,'working')
    assert.equal(prompt().cost,0)
    panel({action:'edit',id,value:{score:100,pinned:true}})
    assert.equal(prompt().cost,0)
    panel({action:'edit',id,value:{until:'',phase:'planned'}})
    assert.match(prompt().text,/已有方案/)
    panel({action:'edit',id,value:{phase:'resolved'}})
    assert.equal(prompt().cost,0)
    assert.equal(panel({status:'resolved'}).counts.resolved,1)
    assert.throws(()=>panel({action:'edit',id,value:{until:'2050-01-60'}}),RangeError)
    assert.throws(()=>panel({action:'edit',id,value:{phase:'unknown'}}),RangeError)
    assert.equal(m.fact(id).phase,'resolved')
  } finally {m.archive.close()}
})

test('a proposal or a failed attempt cannot claim success even if the model marks it resolved',()=>{
  for (const q of ['我打算试试手机推送。','要不装个插件？','可能这样就能解决了。','打算试试通知，但还没动手。']) {
    assert.equal(proposedPhase('resolved',q),'planned')
  }
  for (const q of ['我装上了但问题没有解决。','我正在调试。','试过了，没用。','仅仅安装好了插件。','我还不能收到通知。']) {
    assert.equal(proposedPhase('resolved',q),'working')
  }
  assert.equal(proposedPhase('resolved','实测通过，手机已收到渲染通知。'),'resolved')
})
