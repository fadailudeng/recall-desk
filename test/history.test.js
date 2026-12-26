import test from 'node:test'
import assert from 'node:assert/strict'
import { join,dirname,basename } from 'node:path'
import { mkdtempSync,mkdirSync,rmSync,writeFileSync,realpathSync,readFileSync } from 'node:fs'
import { zstdCompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { importHistory } from '../history.js'
import { historyTask } from '../importer.js'
import { manage } from '../panel.js'
import { Memory } from '../memory.js'
import { Archive } from '../store.js'
import { ws,other } from './support.js'
import { decisionSummary } from '../decisions.js'

function sandbox(t) {
  const base=realpathSync(tmpdir())
  const dir=mkdtempSync(join(base,'recall-import-'))
  const src=join(dir,'logs'),dst=join(dir,'store')
  mkdirSync(src)
  const a=new Archive(join(dst,'chat-memory.sqlite3'))
  const m=new Memory(a)
  const job=historyTask(m,dst,src)
  const worker={history:job}
  const rpc=(action,args={})=>manage(m,worker,{workspace:ws,action,...args})
  async function finishTask() {
    const end=Date.now()+15000
    while(job.status().running && Date.now()<end) await wait(10)
    assert.equal(job.status().running,false)
    return job.status()
  }
  t.after(async()=>{
    job.close()
    await finishTask()
    a.close()
    const path=realpathSync(dir)
    assert.equal(dirname(path),base)
    assert.match(basename(path),/^recall-import-/)
    rmSync(path,{recursive:true,force:true,maxRetries:2})
  })
  function log(id,questions,opts={}) {
    const folder=join(src,'nested',opts.folder||id)
    mkdirSync(folder,{recursive:true})
    const start=Date.now()-100000
    const events=[{type:'session',id,version:4,createdAt:start,cwd:ws,...opts.header},
      {type:'session/title',data:{title:opts.title||'旧会话'}}]
    for (const [n,q] of questions.entries()) {
      const turn=n+1,time=start+turn
      events.push({type:'turn/start',time,data:{turn}},
        {type:'user/message',data:{source:{kind:'recall-desk-memory'},content:'不导入插件的提示词'}},
        {type:'user/message',data:{source:{kind:'user'},content:q}},
        {type:'assistant/message',data:{turn,message:{content:[{type:'text',text:'好的。'}]}}},
        {type:'turn/end',time:time+10,data:{turn,reason:{kind:'completed'}}})
    }
    if (opts.open) events.pop()
    const raw=Buffer.from(events.map(x=>JSON.stringify(x)).join('\n'))
    const file=join(folder,'session.v4.jsonl'+(opts.compressed?'.zstd':''))
    writeFileSync(file,opts.compressed?Buffer.concat([zstdCompressSync(raw.subarray(0,125)),zstdCompressSync(raw.subarray(125))]):raw)
    return file
  }
  return {a,m,log,src,dst,job,rpc,finishTask}
}

test('one desktop click imports only genuine turns from DSH, skips private/hidden input, and remains idempotent',async t=>{
  const {rpc,log,m,a,finishTask,src}=sandbox(t)
  const f=log('old',['我是水彩画家。','/no-memory 我的测试内容','请忘记 M15','未完成。'],{compressed:true,open:true,title:'私有标题'})
  const before=readFileSync(f)
  writeFileSync(join(dirname(f),'session.v3.jsonl'),'ignore me')
  log('extra',['我喜欢攀岩。'],{header:{cwd:other}})
  log('child',['我不是用户。'],{header:{origin:'subagent'}})
  const result=rpc('importStart',{scope:'all',sessionsDir:join(src,'not-a-folder'),dataDir:'ignored'})
  assert.equal(result.running,true)
  assert.equal(rpc('importStart',{scope:'workspace'}).started,result.started)
  const done=await finishTask()
  assert.equal(done.phase,'done',JSON.stringify(done))
  assert.deepEqual([done.sessionLogs,done.scanned,done.insertedTurns,done.workspaces,done.subagentSessions,done.skippedPrivate,done.openTurns],
    [3,3,2,2,1,2,1])
  assert.equal(a.read(ws,'old',1,4)[0].question,'我是水彩画家。')
  assert.equal(a.read(ws,'old',1,4).length,1)
  assert.equal(a.read(ws,'extra',1,1).length,0)
  assert.equal(a.read(other,'extra',1,1).length,1)
  assert.doesNotMatch(a.list(ws)[0].title,/私有标题/)
  assert.equal(m.sql('SELECT count(*) n FROM rd_decisions').get().n,0)
  assert.equal(decisionSummary(m,ws).pending,0)
  assert.equal(rpc('load').counts.archived,1)
  assert.doesNotMatch(JSON.stringify(rpc('importStatus')),/水彩画家|私有标题|测试内容/)
  rpc('importStart',{scope:'all'})
  const twice=await finishTask()
  assert.deepEqual([twice.insertedTurns,twice.existingTurns,twice.indexedTurns],[0,2,0])
  assert.deepEqual(readFileSync(f),before)
  assert.deepEqual(m.sql('PRAGMA foreign_key_check').all(),[])
})

test('scope filtering, raw-only mode and an archive opt-out operate independently',async t=>{
  const {rpc,log,m,finishTask}=sandbox(t)
  log('a',['我喜欢学习古典吉他。'])
  log('b',['我喜欢爵士乐。'],{header:{cwd:other}})
  assert.throws(()=>rpc('importStart',{scope:'unknown'}))
  m.configure({archiveText:false})
  assert.throws(()=>rpc('importStart',{scope:'workspace'}))
  m.configure({archiveText:true,automaticMemory:false})
  rpc('importStart',{scope:'workspace'})
  const res=await finishTask()
  assert.equal(res.otherWorkspaces,1)
  assert.equal(res.insertedTurns,1)
  assert.equal(m.sql('SELECT count(*) n FROM rd_facts').get().n,0)
  assert.equal(m.sql('SELECT count(*) n FROM turns').get().n,1)
  assert.match(rpc('preview',{level:5,query:'古典吉他'}).text,/古典吉他/)
})

test('partial failures have counts, never disclose local log text and do not block good files',async t=>{
  const {rpc,log,finishTask}=sandbox(t)
  log('one',['我练习水彩。'])
  const broken=log('two',['我练习雕刻。'])
  writeFileSync(broken,'{"type":"session"}\nnot-json 聊天原话')
  rpc('importStart',{scope:'all'})
  const result=await finishTask()
  assert.equal(result.phase,'partial')
  assert.equal(result.failedLogs,1)
  assert.equal(result.insertedTurns,1)
  assert.ok(!JSON.stringify(result).includes('聊天原话'))
  log('two',['我练习雕刻。'])
  rpc('importStart',{scope:'all'})
  const done=await finishTask()
  assert.equal(done.phase,'done')
  assert.equal(done.insertedTurns,1)
  assert.equal(done.existingTurns,1)
})

test('only committed batches survive a stop, and resuming leaves a consistent archive',t=>{
  const {m,log,src}=sandbox(t)
  log('big',Array.from({length:129},(_,i)=>'帮我核查第'+i+'张图片。'))
  let stop=false
  const part=importHistory(m,src,{cancel:()=>stop,report:state=>{if(state.insertedTurns>=32)stop=true}})
  assert.equal(part.phase,'cancelled')
  assert.equal(part.insertedTurns,32)
  const res=importHistory(m,src)
  assert.deepEqual([res.insertedTurns,res.existingTurns],[97,32])
  assert.equal(m.sql('SELECT count(*) n FROM rd_processed').get().n,129)
  assert.equal(m.sql('SELECT count(*) n FROM rd_user_index').get().n,129)
  assert.equal(m.sql('PRAGMA quick_check').get().quick_check,'ok')
})

test('real worker cancellation, refresh and a clean restart are supported',async t=>{
  const {log,job,rpc,finishTask}=sandbox(t)
  log('large',Array.from({length:300},(_,i)=>'核对编号 '+i+' 的练习。'))
  rpc('importStart',{scope:'all'})
  assert.equal(rpc('importStop').stopping,true)
  const stopped=await finishTask()
  assert.equal(stopped.phase,'cancelled')
  assert.equal(stopped.insertedTurns,0)
  job.start()
  const res=await finishTask()
  assert.equal(res.insertedTurns,300)
  assert.equal(job.status().phase,'done')
})

test('missing session directory produces an actionable failure without making a new source directory',async t=>{
  const {m,src,dst}=sandbox(t)
  const task=historyTask(m,dst,join(src,'missing'))
  task.start()
  const end=Date.now()+5000
  while(task.status().running && Date.now()<end) await wait(10)
  assert.equal(task.status().phase,'failed')
  assert.match(task.status().message,/会话目录/)
  task.close()
})

test('old imports cannot reintroduce forgotten evidence through a renamed session or title',async t=>{
  const {m,log,a,rpc,finishTask}=sandbox(t)
  const q='请记住，我的代号是青芒书。'
  log('one',[q])
  rpc('importStart',{scope:'all'})
  await finishTask()
  const id=m.sql('SELECT id FROM rd_facts').get().id
  m.purge(id,ws,m.previewRemoval(id,ws).version)
  log('renamed',[q],{title:q})
  rpc('importStart',{scope:'all'})
  const stats=await finishTask()
  assert.equal(stats.blockedTurns,1)
  assert.equal(stats.existingTurns,1)
  assert.deepEqual(a.keywords(ws,'青芒书'),[])
  assert.equal(a.read(ws,'renamed',1,1).length,0)
  assert.equal(m.sql("SELECT count(*) n FROM turns WHERE question<>''").get().n,0)
})
