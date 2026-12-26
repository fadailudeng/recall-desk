import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture,ws,other } from './support.js'
import { lookup,trace,rawTurn,userHits,byWords } from '../retrieval.js'
import { organize } from '../organizer.js'

const secret='洛洛橙'
const q='请记住，我最喜欢的颜色是洛洛橙。'
test('a visible cross-workspace summary may be paused but an unshared memory cannot be targeted by guessing an ID',t=>{
  const {m,seed,write,all,ask}=fixture(t)
  seed([q,{workspace:other}])
  const {id}=all()[0]
  assert.equal(write('请忘记 M'+id+'。').forgotten,false)
  assert.equal(m.fact(id).status,'active')
  m.configure({globalProfile:true})
  assert.match(ask('我最喜欢的颜色是什么？').text,/洛洛橙/)
  assert.ok(write('请忘记 M'+id+'。').forgotten)
  assert.equal(m.fact(id).status,'paused')
  assert.deepEqual(lookup(m,{workspace:null,query:secret}),[])
  m.resume(id,other)
  write('上次我用什么颜色？',{reply:'你上次挑中了洛洛橙。'})
  assert.ok(write('请忘记洛洛橙。').forgotten)
  assert.doesNotMatch(ask('我最喜欢什么颜色？').text,/洛洛橙/)
  assert.deepEqual(lookup(m,{workspace:null,query:secret}),[])
  write('我正在学习水墨绘画。',{workspace:other})
  assert.match(ask('我在学什么？').text,/水墨绘画/)
  assert.ok(write('请忘记水墨绘画。').forgotten)
  m.flush(true)
  assert.doesNotMatch(ask('我在学什么？').text,/水墨绘画/)
  assert.deepEqual(lookup(m,{workspace:null,query:'水墨绘画'}),[])
})
test('deleting a short nickname also hides its occurrence in an unrelated assistant reply',t=>{
  const {m,seed,all,a}=fixture(t)
  seed('请记住，我叫萤草。',['谢谢。',{reply:'下次见，萤草。'}])
  const id=all()[0].id
  assert.equal(m.previewRemoval(id,ws).turns,2)
  m.purge(id,ws,m.previewRemoval(id,ws).version)
  assert.deepEqual(a.keywords(ws,'萤草'),[])
})
test('unstructured material can be forgotten without fabricating a statement after resume',t=>{
  const {a,m,seed,write,all}=fixture(t)
  seed(['看过了。',{session:'receipt',reply:'电子单据代号 FR-3908。'}])
  assert.equal(all().length,0)
  assert.ok(a.keywords(ws,'FR-3908').length)
  assert.ok(write('请把 FR-3908 这件事忘了。').forgotten)
  assert.deepEqual(a.keywords(ws,'FR-3908'),[])
  const pause=all('paused')[0]
  assert.equal(pause.speaker,'suppression')
  m.resume(pause.id,ws)
  assert.equal(all().length,0)
  assert.equal(all('paused').length,0)
  assert.ok(a.keywords(ws,'FR-3908').length)
  assert.ok(write('以后不要再提 FR-3908。').forgotten)
  const marker=all('paused')[0]
  m.purge(marker.id,ws,m.previewRemoval(marker.id,ws).version)
  assert.deepEqual(a.keywords(ws,'FR-3908'),[])
})
function setup(t) {
  const f=fixture(t)
  const {seed,m,a}=f
  seed([q,{session:'pigment',note:'最喜欢这一种特别暖和的颜色。',reply:'我会记住洛洛橙。'}],
    ['请记住，我用羊毫笔画水墨。',{session:'pigment',turn:2}],
    ['继续上一个练习。',{session:'pigment',turn:3,reply:'背景沿用洛洛橙。'}],
    ['我最喜欢的颜色是洛洛橙。',{session:'elsewhere',workspace:other}])
  const id=m.sql("SELECT id FROM rd_facts WHERE workspace=? AND body LIKE ? AND speaker='user'").get(ws,'%'+secret+'%').id
  a.saveVectors('test',[{id:1},{id:2},{id:3}],[[1,0],[0,1],[1,0]])
  return {...f,id}
}
function absent(f) {
  const {ask,m,id,a}=f
  assert.ok(!ask('我最喜欢的颜色是什么？').text.includes(secret))
  assert.ok(!ask('我最喜欢的颜色当时是什么，为什么？').text.includes(secret))
  assert.deepEqual(m.origins(id),[])
  assert.deepEqual(byWords(m,ws,secret),[])
  assert.deepEqual(lookup(m,{workspace:ws,query:secret}),[])
  assert.deepEqual(userHits(m,ws,secret),[])
  assert.deepEqual(a.keywords(ws,secret),[])
  assert.deepEqual(a.semantic(ws,'test',[1,0],'',10),[])
  assert.equal(rawTurn(m,ws,1),undefined)
  assert.ok(!JSON.stringify(a.list(ws)).includes(secret))
  assert.ok(!JSON.stringify(a.read(ws,'pigment',1,4)).includes(secret))
  assert.ok(!JSON.stringify(a.matches(ws,[1,2,3],secret)).includes(secret))
  assert.ok(!JSON.stringify(trace(m,{workspace:ws,query:'为什么用洛洛橙？',facts:[id],turns:[1,2,3],vectors:[1,3]})).includes(secret))
  assert.ok(!JSON.stringify(a.pendingVectors(ws,'new','',8)).includes(secret))
  assert.deepEqual(a.read(ws,'pigment',1,4).map(x=>x.turn),[2])
  assert.ok(a.keywords(other,secret).length>0)
}

test('pause covers paraphrases, other turns and title, resume reverses only this pause',t=>{
  const f=setup(t)
  const {m,id,a,all}=f
  assert.equal(m.forget(id,other),false)
  assert.ok(m.forget(id,ws))
  absent(f)
  assert.ok(!all().some(x=>x.speaker==='note'))
  m.wake([id],ws)
  assert.equal(m.fact(id).status,'paused')
  m.resume(id,ws)
  assert.equal(m.fact(id).status,'active')
  assert.equal(a.read(ws,'pigment',1,4).length,3)
  assert.ok(a.semantic(ws,'test',[1,0],'',10).length)
  assert.ok(f.ask('我最喜欢的颜色是什么？').text.includes(secret))
})

test('a natural forget request suppresses the right target and is not archived',t=>{
  const f=setup(t)
  const r=f.write('请忘记洛洛橙。')
  assert.equal(r.forgotten,true)
  assert.equal(r.archived,false)
  absent(f)
  assert.equal(f.count('turns'),4)
})

test('purge checks scope and version, removes SQLite text and vectors, defeats log reimport',t=>{
  const f=setup(t)
  const {m,a,id,seed}=f
  assert.throws(()=>m.purge(id,ws))
  const before=m.previewRemoval(id,ws)
  assert.equal(before.turns,2)
  assert.equal(before.facts,2)
  assert.throws(()=>m.purge(id,other,before.version))
  m.forget(id,ws)
  assert.throws(()=>m.purge(id,ws,before.version))
  const preview=m.previewRemoval(id,ws)
  const deleted=m.purge(id,ws,preview.version)
  assert.deepEqual(deleted,preview)
  assert.equal(m.fact(id),undefined)
  assert.equal(m.sql('SELECT count(*) AS n FROM vectors WHERE turn_id IN (1,3)').get().n,0)
  assert.equal(m.sql('SELECT count(*) n FROM turns WHERE id IN (1,3) AND question||reply||note<>?').get('').n,0)
  assert.equal(m.sql("SELECT title FROM sessions WHERE id='pigment'").get().title,'')
  assert.deepEqual(m.sql('PRAGMA foreign_key_check').all(),[])
  absent(f)
  seed([q,{session:'pigment'}],[q,{session:'clone'}],['请记住，以后我还是喜欢洛洛橙这个颜色。',{session:'other-clone'}])
  // These copies have different answers/notes. Only exact historical copies
  // may be erased. Similarities stay quarantined for explicit owner review.
  assert.equal(m.sql("SELECT count(*) n FROM turns JOIN rd_hidden ON turn_id=id WHERE session LIKE '%clone' AND question<>''").get().n,2)
  assert.equal(m.sql("SELECT count(*) n FROM rd_facts WHERE speaker='quarantine' AND status='paused'").get().n,2)
  assert.equal(m.importAll(),0)
  absent(f)
})

test('forgetting a nickname does not erase a later unrelated word, and duplicate imports are isolated',t=>{
  const {m,seed,write,all,a,ask}=fixture(t)
  seed(['请记住，我叫小满。',{session:'first'}],['小满节气的这张海报用青色。',{session:'before'}])
  const id=all()[0].id
  assert.ok(write('请忘记我的名字。').forgotten)
  assert.equal(m.fact(id).status,'paused')
  const preview=m.previewRemoval(id,ws)
  assert.equal(preview.turns,1)
  m.purge(id,ws,preview.version)
  const next='小满节气的海报项目确定用蓝绿色。请记住，交付格式用 PNG。'
  write(next,{session:'poster'})
  assert.equal(a.read(ws,'poster',1,1)[0].question,next)
  assert.equal(a.read(ws,'before',1,1).length,1)
  assert.ok(ask('小满节气的海报项目交付格式是什么？').text.includes('PNG'))
  seed(['请记住，我叫小满。',{session:'identical'}])
  assert.equal(m.sql("SELECT question FROM turns WHERE session='identical'").get().question,'')
  write('关于今天的新项目，跟小满说晚安。',{session:'other-word',reply:'晚安，小满。'})
  assert.equal(a.read(ws,'other-word',1,1).length,0)
  const marker=all('paused').find(f=>f.speaker==='quarantine')
  assert.ok(marker)
  m.resume(marker.id,ws)
  assert.equal(a.read(ws,'other-word',1,1)[0].reply,'晚安，小满。')
  assert.equal(m.fact(marker.id),undefined)
  assert.equal(a.read(ws,'first',1,1).length,0)
})

test('a pending item and a classifier response cannot recreate a forgotten entry',async t=>{
  const f=fixture(t,{organizer:'deepseek',everyTurns:1})
  const {write,m,all}=f
  write('我是银杏社的版画作者。我的业余时间会做木刻。')
  const batch=m.flush()
  const id=all()[0].id
  let unblock,called
  const started=new Promise(resolve=>{called=resolve})
  const stream={async *stream(){
    called()
    await new Promise(resolve=>{unblock=resolve})
    yield {type:'text-delta',text:JSON.stringify([{n:0,kind:'core',quote:'我的业余时间会做木刻。'}])}
  }}
  const pending=organize(m,batch,stream,new AbortController().signal)
  await Promise.race([started,pending.then(()=>assert.fail('mock classifier did not start'))])
  m.forget(id,ws)
  unblock()
  assert.equal(await pending,0)
  assert.equal(all().length,0)
  write('请记住，我的代号是藤蔓雪。我最近在学习雕刻。')
  const next=all()[0].id
  assert.equal(m.sql("SELECT count(*) n FROM rd_processed WHERE pending IS NOT NULL").get().n,1)
  m.forget(next,ws)
  assert.equal(m.flush(true).processed,0)
  assert.equal(all().length,0)
})
