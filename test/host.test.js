import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname,basename,join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { apply } from '../index.js'
import { Archive } from '../store.js'
import { Memory } from '../memory.js'
import { SOURCE } from '../context.js'
import { available } from '../tools.js'
import { defaults } from '../settings.js'
import { other,ws,epoch } from './support.js'

test('tool selection hides unused schemas but exposes all paths needed for a follow-up',()=>{
  const tools=['list','search','trace','read','remember']
  const visible=(q,cfg={})=>tools.filter(k=>available('recall_desk_'+k,q,{...defaults,mode:'local',...cfg}))
  assert.deepEqual(visible('冰岛首都在哪里？'),[])
  assert.deepEqual(visible('有没有什么适合我周末做的小项目？'),[])
  assert.deepEqual(visible('当时是怎么选的？不要用工具。'),[])
  assert.deepEqual(visible('我的项目里有哪些还没有做完？'),['search','trace','read'])
  assert.deepEqual(visible('当时为什么要改成这样？'),['search','trace','read'])
  assert.deepEqual(visible('查一下我们上次会话中说的事。'),['list','search','trace','read'])
  assert.deepEqual(visible('请记住，我喜欢芦苇绿。'),['remember'])
  assert.deepEqual(visible('徒弟你记住了吧😂'),[])
  assert.deepEqual(visible('上次渲染一段短片花了三个多小时。请只回复收到。'),[])
  assert.deepEqual(visible('Recall Desk 帮我查原文。'),tools)
  assert.deepEqual(visible('周末好',{toolAccess:'always'}),tools)
  assert.deepEqual(visible('Recall Desk 帮我查原文。',{toolAccess:'off'}),[])
  assert.deepEqual(visible('/no-memory 不用记住我。',{toolAccess:'always'}),[])
  assert.deepEqual(visible('不用参考我的历史，推荐一个新项目。',{toolAccess:'always'}),[])
})

function scratch(t,beforeCleanup=()=>{}) {
  const base=realpathSync(tmpdir())
  const path=mkdtempSync(join(base,'recall-fixture-'))
  t.after(()=>{
    beforeCleanup()
    const resolved=realpathSync(path)
    assert.equal(dirname(resolved),base)
    assert.ok(basename(resolved).startsWith('recall-fixture-'))
    rmSync(resolved,{recursive:true})
  })
  return path
}

function harness(t,config={}) {
  const dispose=[]
  const dataDir=scratch(t,()=>{for(const close of dispose.reverse())close()})
  const env=process.env.RECALL_DESK_DSH_DATA_DIR
  delete process.env.RECALL_DESK_DSH_DATA_DIR
  if (env!==undefined) t.after(()=>{process.env.RECALL_DESK_DSH_DATA_DIR=env})
  const tools=new Map(),handlers={},requests=[]
  const ctx={
    tools:{register(tool){tools.set(tool.name,tool)}},
    systemPrompt:{section(s){assert.match(s.text({}),/recall_desk/)}},
    llm:{async *stream(input){requests.push(input);yield {type:'text-delta',text:'[]'}}},
    effect(fn){const r=fn();if(typeof r==='function')dispose.push(r)},
    on(name,fn){handlers[name]=fn},
  }
  apply(ctx,{dataDir,mode:'local',...config})
  const a=new Archive(join(dataDir,'chat-memory.sqlite3'))
  const m=new Memory(a,{mode:'local',...config})
  dispose.push(()=>a.close())
  const make=(id,cwd=ws,origin='user')=>{
    const events=[]
    const session={id,header:{cwd,origin},surface:{nodes:[]},eventAt:i=>events[i],
      append(type,data,intent={surfaceOp:'append'}) {
        const event={seq:events.length,time:Date.now(),type,data,...intent}
        events.push(event)
        if (event.surfaceOp==='append') session.surface.nodes.push(event.seq)
        else if(event.surfaceOp?.op==='replace') {
          const i=session.surface.nodes.indexOf(event.surfaceOp.startSeq)
          assert.notEqual(i,-1)
          assert.equal(events[session.surface.nodes[i]].data.source.kind,SOURCE)
          session.surface.nodes.splice(i,1,event.seq)
        }
        handlers['session/event'](session,event)
      },
    }
    const agent={session}
    const signal=new AbortController().signal
    let turn=0
    async function start(question) {
      session.append('turn/start',{turn:++turn},{})
      const user={id:'u'+turn,role:'user',source:{kind:'user'},content:[{type:'text',text:question}]}
      const input={kind:'enter',messages:[user]}
      const notFirst=await handlers['agent/pre-step']({agent,step:2,signal},async()=>input)
      assert.equal(notFirst,input)
      const next=await handlers['agent/pre-step']({agent,step:1,signal},async()=>input)
      for(const message of next.messages) session.append('user/message',message)
      const active=session.surface.nodes.map(i=>events[i]).filter(x=>x.data.source?.kind===SOURCE)
      assert.ok(active.length<=1)
      return active[0]?.data.content[0].text||''
    }
    const finish=(text='收到。',interrupted=false)=>{
      if(text) session.append('assistant/message',{turn,interrupted,message:{role:'assistant',content:text}})
      session.append('turn/end',{turn,reason:{kind:interrupted?'aborted':'completed'}},{})
    }
    const tool=async (name,args)=>JSON.parse(await tools.get(name==='desk'?'recall_desk':'recall_desk_'+name).execute(args,{agent,signal}))
    return {start,finish,tool,session}
  }
  return {make,m,a,requests,tools}
}

test('0.4 DSH hook: the model controls writing, jumps to L5 and leaves a single source-traceable slot',async t=>{
  const {m,make,requests,a}=harness(t,{mode:'agent'})
  const first=make('dialog')
  const quote='我常用针管笔为图书馆制作藏书票。'
  await first.start(quote)
  const reply=await first.tool('desk',{save:[{kind:'skill',quote,brief:'针管笔藏书票',topic:'绘画',score:86,confidence:96}]})
  assert.equal(reply.queued,1)
  first.finish()
  const follow=make('follow')
  const overview=await follow.start('有啥好玩的主意？')
  assert.match(overview,/针管笔藏书票/)
  const r=await follow.tool('desk',{level:5,query:'M1'})
  assert.ok(r.items.some(x=>x.user===quote))
  const stat=m.sql('SELECT * FROM rd_usage WHERE workspace=?').get(ws)
  assert.equal(stat.calls,1)
  assert.equal(stat.depth,5)
  assert.ok(stat.cost>stat.first_cost)
  follow.finish()
  assert.equal(a.read(ws,'follow',1,1)[0].question,'有啥好玩的主意？')
  assert.doesNotMatch(await follow.start('/no-memory 这轮略过'),/针管笔/)
  assert.ok((await follow.tool('desk',{level:5,query:'M1'})).notice)
  follow.finish()
  assert.equal(requests.length,0)
})

test('agent exposes one compact lookup schema, rejects a stale mutator and keeps mixed turns writable',async t=>{
  const {m,make,tools}=harness(t,{mode:'agent'})
  const h=make('read-only')
  const q='我上周用手绘地图做了寻宝路线。'
  await h.start(q)
  const f=await h.tool('desk',{save:[{kind:'skill',quote:q,score:80,confidence:92}]})
  assert.equal(f.queued,1)
  h.finish()
  await h.start('我上周做了什么？')
  assert.deepEqual(Object.keys(tools.get('recall_desk_lookup').parameters.properties).sort(),['level','offset','query','scope'])
  const stale=await h.tool('desk',{save:[{quote:q,same:1}]})
  assert.ok(stale.notice)
  const r=await h.tool('lookup',{level:5,query:'M1 | 手绘地图',used:[1],save:[{quote:q,same:1}]})
  assert.ok(r.items.some(x=>x.user===q))
  h.finish()
  const current=m.sql('SELECT observations,score,uses FROM rd_facts WHERE id=1').get()
  assert.deepEqual([current.observations,current.score,current.uses],[1,80,0])
  const row=m.sql('SELECT via,status FROM rd_decisions ORDER BY turn_id DESC LIMIT 1').get()
  assert.deepEqual([row.via,row.status],['read','skip'])
  const n='我昨天开始学习折纸。'
  await h.start(n+'上周学过哪些？')
  assert.ok((await h.tool('lookup',{level:5,query:'地图'})).notice)
  assert.equal((await h.tool('desk',{save:[{kind:'skill',quote:n,score:81,confidence:95}]})).queued,1)
  h.finish()
})

test('DSH hook: pre-step injects once, does not archive itself, accepts multiple notes, honors private actions',async t=>{
  const {make,m,requests,a,tools}=harness(t)
  assert.equal(tools.size,7)
  assert.equal(available('recall_desk_lookup','上次做了什么？',m.cfg),false)
  const early=make('early')
  await early.start('请记住，雾岚项目的归档格式改为 tar.gz。')
  assert.ok((await early.tool('remember',{note:'验证解压权限。'})).queued)
  assert.equal((await early.tool('remember',{note:'保留一份离线副本。'})).count,2)
  early.finish()
  const late=make('late')
  assert.match(await late.start('雾岚项目的归档格式是什么？'),/tar\.gz/)
  const search=await late.tool('search',{query:'雾岚项目'})
  assert.equal(search.method,'keyword')
  assert.equal(search.matches[0].session,'early')
  const source=await late.tool('read',{session:'early',turn:1})
  assert.match(source.turns[0].note,/权限。[\s\S]*离线副本/)
  const result=await late.tool('trace',{query:'雾岚项目的原文',session:'early',turn:1})
  assert.equal(result.evidence[0].turn,1)
  late.finish('tar.gz')
  assert.equal(a.read(ws,'late',1,1)[0].question,'雾岚项目的归档格式是什么？')
  await late.start('/no-memory 这一轮不写入')
  assert.ok((await late.tool('search',{query:'雾岚'})).notice)
  late.finish('本次内容不保存。')
  await late.start('徒弟你记住了吧😂')
  assert.ok(!(await late.tool('remember',{note:'记住一个玩笑。'})).queued)
  late.finish()
  const item=m.sql("SELECT id FROM rd_facts WHERE speaker='user'").get()
  const status=await late.start('请忘记 M'+item.id)
  assert.match(status,/已暂停/)
  assert.doesNotMatch(status,/tar\.gz/)
  late.finish()
  assert.ok(!a.read(ws,'late',1,5).some(x=>/忘记|no-memory|历史资料/.test(x.question)))
  assert.equal(m.fact(item.id).status,'paused')
  assert.equal(requests.length,0)
})

test('scope=all requires a current, explicit request, disabled scope and subagent sessions cannot read',async t=>{
  const {m,make,a}=harness(t)
  const x=make('x',other)
  await x.start('请记住，雨水项目的端口确定为 8798。')
  x.finish()
  const y=make('y')
  assert.doesNotMatch(await y.start('雨水项目用哪个端口？'),/8798/)
  const args={query:'雨水',scope:'all'}
  assert.ok((await y.tool('search',args)).notice)
  assert.equal((await y.tool('read',{session:'x',turn:1})).turns.length,0)
  y.finish()
  await y.start('在所有工作区查一下雨水项目。')
  assert.equal((await y.tool('search',args)).matches[0].workspace,other)
  m.configure({crossWorkspace:false})
  assert.ok((await y.tool('search',args)).notice)
  y.finish()
  const sub=make('sub',ws,'subagent')
  assert.equal(await sub.start('我是谁？'),'')
  assert.ok((await sub.tool('list',{})).notice)
  sub.finish()
  assert.ok(!a.list(ws).some(row=>row.session==='sub'))
})

test('long source texts can be read in pages and secret markers are redacted before splitting',async t=>{
  const {make}=harness(t)
  const src=make('long')
  await src.start('请看材料。')
  src.finish('文'.repeat(2992)+'password=abcdef1234567890 '+'中'.repeat(3650)+'尾行')
  const dest=make('dest')
  await dest.start('原文中怎么说？')
  let offset=0,content='',n=0
  do {
    const {turns}=await dest.tool('read',{session:'long',turn:1,field:'reply',offset})
    content+=turns[0].reply
    offset=turns[0].nextOffset
    assert.ok(++n<8)
  } while(offset)
  assert.equal(n,3)
  assert.match(content,/尾行$/)
  assert.match(content,/已隐藏/)
  assert.doesNotMatch(content,/abcdef1234567890/)
  dest.finish()
})

test('backfill v3 multi-frame zstd preserves characters across frames, skips old versions, subagents, private and incomplete turns',t=>{
  const root=scratch(t),logs=join(root,'logs'),data=join(root,'data')
  const script=fileURLToPath(new URL('../backfill.js',import.meta.url))
  const header={type:'session',id:'z',cwd:ws,createdAt:epoch}
  const pack=(turn,q)=>[
    {type:'turn/start',data:{turn}},{type:'user/message',data:{source:{kind:SOURCE},content:'never import context'}},
    {type:'user/message',data:{source:{kind:'user'},content:q}},
    {type:'assistant/message',data:{turn,message:{content:[{type:'text',text:'已完成。'}]}}},
    {type:'turn/end',time:epoch+turn,data:{turn,reason:{kind:'completed'}}},
  ]
  for(const d of ['a','b'])mkdirSync(join(logs,d),{recursive:true})
  const raw=Buffer.from([header,{type:'session/title',data:{title:'这轮别记的花名'}},...pack(1,'我是彩绘师，擅长手绘。'),...pack(2,'这轮请不要记住。'),
    ...pack(3,'请忘记 M1'),...pack(4,'还没结束').slice(0,-1)].map(r=>JSON.stringify(r)).join('\n'))
  const split=raw.indexOf('彩绘师')+1
  writeFileSync(join(logs,'a','session.v3.jsonl.zstd'),Buffer.concat([zstdCompressSync(raw.subarray(0,split)),zstdCompressSync(raw.subarray(split))]))
  writeFileSync(join(logs,'a','session.jsonl'),'not the selected version')
  writeFileSync(join(logs,'b','session.v3.jsonl'),JSON.stringify({...header,id:'sub',origin:'subagent'}))
  const run=()=>{
    const p=spawnSync(process.execPath,['--disable-warning=ExperimentalWarning',script,data,logs],{encoding:'utf8',windowsHide:true})
    assert.equal(p.status,0,p.stderr)
    return JSON.parse(p.stdout)
  }
  const first=run()
  assert.equal(first.insertedTurns,1)
  assert.equal(first.skippedPrivate,2)
  assert.equal(first.openTurns,1)
  assert.equal(first.subagentSessions,1)
  const twice=run()
  assert.equal(twice.existingTurns,1)
  assert.equal(twice.indexedTurns,0)
  const archive=new Archive(join(data,'chat-memory.sqlite3'))
  try {
    assert.equal(archive.read(ws,'z',1,4)[0].question,'我是彩绘师，擅长手绘。')
    assert.equal(archive.read(ws,'z',1,4).length,1)
    assert.doesNotMatch(archive.list(ws)[0].title,/花名/)
    const m=new Memory(archive)
    const id=m.sql('SELECT id FROM rd_facts').get().id
    m.purge(id,ws,m.previewRemoval(id,ws).version)
    mkdirSync(join(logs,'copy'))
    const copy=[{...header,id:'copied-id'},...pack(1,'我是彩绘师，擅长手绘。')]
    writeFileSync(join(logs,'copy','session.v3.jsonl'),copy.map(e=>JSON.stringify(e)).join('\n'))
    assert.equal(run().indexedTurns,1)
    assert.equal(archive.read(ws,'copied-id',1,1).length,0)
    assert.deepEqual(archive.keywords(ws,'彩绘师'),[])
    assert.equal(m.sql("SELECT count(*) n FROM turns WHERE question<>''").get().n,0)
  } finally {archive.close()}
})
