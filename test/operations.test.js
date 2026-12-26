import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture,ws,other } from './support.js'
import { manage,attachPanel } from '../panel.js'
import { organize,scheduler } from '../organizer.js'
import { pageTurns } from '../tools.js'
import { tokens } from '../settings.js'
import { searchWithVectors } from '../ollama.js'

test('panel validation and preview share settings with the plugin; write operations are scoped',t=>{
  const {m,seed}=fixture(t)
  const actions=[]
  const worker={notify(){actions.push('notify')},run(){actions.push('run')}}
  const call=(action,extra={})=>manage(m,worker,{action,workspace:ws,...extra})
  seed('我平时使用 Blender 建模。',['我是景观设计师。',{workspace:other,session:'other'}])
  const first=call('load')
  assert.equal(first.settings.budget,10000)
  assert.equal(first.counts.active,1)
  assert.equal(first.spaces.length,2)
  const fact=first.facts[0]
  const source=call('source',{id:fact.id,turnId:fact.origins[0].id})
  assert.match(source.question,/建模/)
  assert.throws(()=>call('source',{id:fact.id,turnId:fact.origins[0].id,workspace:other}))
  assert.throws(()=>call('settings',{value:{instantScore:55}}))
  assert.throws(()=>call('settings',{value:{globalProfile:true}}))
  assert.throws(()=>call('settings',{value:{organizer:'deepseek'}}))
  assert.equal(call('settings',{value:{organizer:'deepseek'},confirmCloud:true}).organizer,'deepseek')
  assert.equal(call('settings',{value:{budget:550,organizer:'rules'}}).budget,550)
  assert.ok(call('preview',{query:'我会哪些技能？'}).cost<=550)
  assert.deepEqual(m.fact(fact.id).activated,fact.activated)
  assert.equal(call('load').usage,null)
  const id=call('create',{value:{text:'习惯早起。',score:93}})
  call('edit',{id,value:{pinned:true,permanent:true,text:'习惯早睡早起。'}})
  assert.equal(call('load',{search:'早睡',pinned:true}).total,1)
  assert.equal(call('load',{page:500}).page,0)
  assert.throws(()=>call('forget',{id}))
  call('forget',{id,confirm:true})
  assert.equal(call('load',{status:'paused'}).total,1)
  call('resume',{id})
  assert.throws(()=>call('purge',{id,confirm:true}))
  const {version}=call('impact',{id})
  call('purge',{id,version,confirm:true})
  assert.equal(m.fact(id),undefined)
  call('organize')
  assert.deepEqual(actions,['notify','notify','run'])
})

test('panel registration uses only the host connection, validates its envelope and disables response caching',async t=>{
  const {m}=fixture(t)
  let route
  attachPanel({inject:([service],fn)=>{
    assert.equal(service,'connection')
    fn({connection:{fetch:{register(x){route=x}}}})
  }},m,{})
  assert.equal(route.path,'/api/recall-desk')
  assert.deepEqual(route.methods,['POST'])
  const request=(body,type='application/json')=>route.fetch(new Request('http://localhost/api/recall-desk',{
    method:'POST',body:JSON.stringify(body),headers:{'content-type':type},
  }))
  assert.equal((await request({},'text/plain')).status,415)
  assert.equal((await request({})).status,400)
  const res=await request({type:'client-request',rpcId:'t',method:'recall-desk',payload:{action:'load',workspace:ws}})
  assert.equal(res.headers.get('cache-control'),'no-store')
  const envelope=await res.json()
  assert.equal(envelope.type,'server-response')
  assert.equal(envelope.result.value.workspace,ws)
})

test('batch queue survives restart, drains in chunks, and never escalates old text to a new cloud mode',t=>{
  const {m,a,seed,write}=fixture(t,{everyTurns:1})
  seed('我习惯早起。')
  for(let i=0;i<65;i++) write('我最近正在学习摄影技法 '+i+'。')
  m.configure({organizer:'deepseek'})
  const restarted=new m.constructor(a)
  assert.equal(restarted.flush(true,other).processed,0)
  assert.deepEqual([32,32,1].map(()=>{
    const r=restarted.flush(true)
    assert.deepEqual(r.model,[])
    return r.processed
  }),[32,32,1])
  assert.equal(restarted.flush(true).processed,0)
  assert.equal(m.sql("SELECT count(*) n FROM rd_facts").get().n,66)
  assert.equal(m.sql("SELECT count(*) n FROM rd_processed WHERE pending IS NOT NULL").get().n,0)
})

test('an opted-in classifier may select verbatim, low-confidence statements only',async t=>{
  const {m,seed,write,all}=fixture(t,{organizer:'deepseek',everyTurns:1})
  const quote='每到周末我都会去旧书店淘书。'
  seed('每到周末我都会去旧货市场。')
  write('徒弟你记住了吧😂')
  write('我有密码=demo-secret-value。')
  write(quote)
  const called=[]
  const llm={async *stream(input){
    called.push(input)
    yield {type:'text-delta',text:JSON.stringify([
      {n:0,kind:'core',quote:'模型杜撰的句子。'},
      {n:0,kind:'core',quote},
      {n:1,kind:'core',quote:'错误编号。'},
    ])}
    yield {type:'finish',reason:{kind:'stop'}}
  }}
  const n=await organize(m,m.flush(),llm,new AbortController().signal)
  assert.equal(n,1)
  assert.equal(called.length,1)
  assert.doesNotMatch(JSON.stringify(called[0]),/demo-secret|旧货市场|徒弟/)
  assert.equal(all('watch')[0].body,quote)
  assert.equal(all('watch')[0].confidence,30)
  assert.equal(all().length,0)
  write('我每年会去两次博物馆。')
  const batch=m.flush()
  m.configure({organizer:'rules'})
  assert.equal(await organize(m,batch,llm,new AbortController().signal),0)
  assert.equal(called.length,1)
})

test('default scheduler really runs after a turn without model requests or repetitive processing',async t=>{
  const {m,write,all}=fixture(t,{everyTurns:1})
  let calls=0
  const worker=scheduler(m,{async *stream(){calls++}})
  try {
    write('我最近正在学习法语。')
    assert.equal(all().length,0)
    worker.notify()
    const until=Date.now()+2000
    while(!all().length && Date.now()<until) await new Promise(r=>setTimeout(r,15))
    assert.equal(all().length,1)
    assert.equal(calls,0)
    assert.equal(m.flush(true).processed,0)
    assert.equal(m.importAll(),0)
  } finally {worker.close()}
})

test('paging includes center, redacts before reading and leaves whole Unicode characters intact',()=>{
  const question='A🌈界'.repeat(960)+'password=dummy-secret-value'
  const records=Array.from({length:9},(_,i)=>({question,reply:'后'.repeat(800),note:'',time:5,turn:i+1,interrupted:0}))
  const small=pageTurns(records,5,undefined,0,512)
  assert.ok(small.turns.some(x=>x.turn===5))
  assert.ok(small.omittedTurns.length)
  assert.ok(tokens(JSON.stringify(small.turns))<=512)
  let offset=0,content=''
  do {
    const {turns:[item]}=pageTurns([records[4]],5,'question',offset,512)
    assert.ok(item.question.isWellFormed())
    assert.ok(!item.nextOffset||item.nextOffset>offset)
    offset=item.nextOffset
    content+=item.question
  } while(offset)
  assert.ok(content.endsWith('password=[已隐藏]'))
  assert.equal(content,question.replace('dummy-secret-value','[已隐藏]'))
})

test('hybrid ranking uses local batches, redacts inputs and cannot reinsert vectors after suppression',async t=>{
  const {seed,a,m,all}=fixture(t)
  seed('我是版画创作者。','天气怎么样？',['例子。',{reply:'secret=test-value'}])
  const calls=[]
  const encode=async xs=>{
    calls.push(xs)
    return xs.map(x=>/美术|版画/.test(x)?[1,0]:[0,1])
  }
  const signal=new AbortController().signal
  const result=await searchWithVectors(a,ws,'美术','fresh',signal,encode)
  assert.deepEqual(result.ids,[1])
  assert.equal(calls.length,2)
  assert.doesNotMatch(JSON.stringify(calls),/test-value/)
  const id=all()[0].id
  m.purge(id,ws,m.previewRemoval(id,ws).version)
  a.saveVectors('bge-m3',[{id:1}],[[1,0]])
  assert.equal(m.sql('SELECT count(*) n FROM vectors WHERE turn_id=1').get().n,0)
  assert.deepEqual((await searchWithVectors(a,ws,'美术','fresh',signal,encode)).ids,[])
})
