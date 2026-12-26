import test from 'node:test'
import assert from 'node:assert/strict'
import { receiptStream, decisionHook, decisionSummary } from '../decisions.js'
import { scenario } from './scenario.js'
import { ws, other } from './support.js'
import { defaults } from '../settings.js'

const delta=(text,index=1)=>({type:'text-delta',text,index})
const end=(text,index=1)=>({type:'block-end',index,block:{type:'text',text}})
const stop={type:'finish',reason:{kind:'stop'}}
const chunks=(str,parts)=>[
  {type:'block-start',blockType:'text',index:1},
  ...parts.map(s=>delta(s)),end(str),{type:'usage',usage:{inputTokens:12}},stop,
]
const deltas=rows=>rows.filter(x=>x.type==='text-delta').map(x=>x.text).join('')
const blocks=rows=>rows.filter(x=>x.type==='block-end' && x.block.type==='text').map(x=>x.block.text).join('')

test('receipt is absent from the displayed stream and the durable answer at every split point',async()=>{
  for (let i=0;i<4;i++) {
    const body='答复原样保留。\n```js\nconsole.log(1)\n```'
    const raw='[[RD'+i+']]\r\n'+body
    for (let n=0;n<=raw.length;n++) {
      const turn={}
      const input=chunks(raw,[raw.slice(0,n),raw.slice(n)])
      const out=await Array.fromAsync(receiptStream(input,turn))
      assert.equal(deltas(out),body)
      assert.equal(blocks(out),body)
      assert.equal(turn.replyCode,i)
      assert.equal(input[3].block.text,raw)
      assert.equal(out.at(-2).usage.inputTokens,12)
    }
  }
})

test('normal answers including similar literals are unmodified, invalid reports never become 0',async()=>{
  for (const raw of ['0','1','[[RD','[[RD0]','[普通链接](https://example.com)','正文 [[RD0]] 不是回执','`[[RD1]]`','  原来的空格','\n\n```json\n[2]\n```','中文🙂']) {
    const turn={}
    const out=await Array.fromAsync(receiptStream(chunks(raw,[...raw]),turn))
    assert.equal(deltas(out),raw)
    assert.equal(blocks(out),raw)
    assert.equal(turn.replyCode,undefined)
  }
  const turn={}
  const out=await Array.fromAsync(receiptStream([delta('[[RD9]]不确定'),stop],turn))
  assert.equal(deltas(out),'不确定')
  assert.ok(turn.replyCode==null)
})

test('only the first text block of the matching main conversation is interpreted',async()=>{
  const turns=new Map([['a',{user:['计算 3+4']}],['b',{user:['/no-memory 你好']}],['literal',{user:['原样输出 [[RD0]]']} ]])
  let hook
  decisionHook({on:(name,fn)=>{assert.equal(name,'llm/stream');hook=fn}},{cfg:defaults},turns)
  const original=[delta('[[RD0]]7'),end('[[RD0]]7'),delta('[[RD0]]',2),end('[[RD0]]',2),stop]
  for (const options of [{},{sessionId:'x'},{sessionId:'literal'},{sessionId:'b'},{sessionId:'a',purpose:'recall-desk-review'}]) {
    assert.equal(hook(options,()=>original),original)
  }
  const tool={type:'tool-call-delta',id:'call',index:3,name:'test',argumentsDelta:'{}'}
  const out=await Array.fromAsync(hook({sessionId:'a'},()=>[tool,...original]))
  assert.equal(out[0],tool)
  assert.equal(deltas(out),'7[[RD0]]')
  assert.equal(blocks(out),'7[[RD0]]')
  assert.equal(turns.get('a').replyCode,0)
  assert.equal(turns.get('b').replyCode,undefined)
})

test('aborted, failed and retried streams cannot supply a stale no-memory decision',async()=>{
  const turn={}
  await Array.fromAsync(receiptStream([end('[[RD0]]收到'),stop],turn))
  assert.equal(turn.replyCode,0)
  for (const kind of ['error','aborted','max-tokens','tool-calls']) {
    await Array.fromAsync(receiptStream([delta('[[RD0]]收到'),{type:'finish',reason:{kind}}],turn))
    assert.equal(turn.replyCode,undefined)
  }
  const out=await Array.fromAsync(receiptStream([end('[[RD3]]重述'),stop],turn))
  assert.equal(blocks(out),'重述')
  assert.equal(turn.replyCode,3)
})

test('explicit zero skips memory and follow-up, missing and incomplete codes queue, raw history still exists',async t=>{
  const {begin,m,all,count}=scenario(t)
  const q='冰岛的首都是哪里？'
  const turn=begin(q)
  turn.state.replyCode=0
  turn.finish()
  assert.equal(decisionSummary(m,ws).pending,0)
  assert.deepEqual(decisionSummary(m,ws).last.codes,[0])
  begin('我喜欢去山里看鸟。').finish()
  assert.equal(decisionSummary(m,ws).last.reason,'missing')
  const invalid=begin('我刚学会唱歌。')
  invalid.state.replyCode=1
  invalid.finish()
  assert.equal(decisionSummary(m,ws).last.reason,'incomplete')
  assert.equal(decisionSummary(m,ws).pending,2)
  assert.equal(all().length,0)
  assert.equal(count('turns'),3)
  const normal=begin('这周过得怎么样？')
  assert.equal((await normal.call({decision:0})).decision,0)
  normal.finish()
  assert.equal(decisionSummary(m,ws).pending,2)
  assert.deepEqual(decisionSummary(m,ws).last.codes,[0])
})

test('save receipts and the committed ledger distinguish new, updated and repeated, including model mismatches',async t=>{
  const {begin,m,all}=scenario(t)
  const save=async(q,decision,raw,actual)=>{
    const h=begin(q)
    const result=await h.call({decision,save:[{quote:q,...raw}]})
    assert.equal(result.decision,actual)
    h.finish()
    const last=decisionSummary(m,ws).last
    assert.deepEqual(last.codes,[actual])
    assert.equal(last.status,'written')
    assert.deepEqual(last.reported,[decision])
  }
  const issue='我在拍定格动画，离开电脑看不到拍摄进度。'
  await save(issue,1,{kind:'project',score:60,confidence:95,phase:'open'},1)
  await save('还是定格动画看不到进度那次。',3,{same:1},3)
  await save('我准备先试试手机通知。',2,{same:1,phase:'planned'},2)
  await save('刚才说的是同一件事。',1,{same:2,phase:'open'},3)
  assert.equal(all().length,1)
  assert.equal(all()[0].phase,'planned')
  assert.equal(decisionSummary(m,ws).pending,0)
})

test('a validated save overrides a contradictory control code and failed evidence is never reported as written',async t=>{
  const {begin,m,all}=scenario(t)
  const q='我在学版画。'
  const h=begin(q)
  await h.submit({kind:'skill'})
  h.state.replyCode=0
  h.finish()
  assert.deepEqual(decisionSummary(m,ws).last.reported,[0])
  assert.deepEqual(decisionSummary(m,ws).last.codes,[1])
  const bad=begin('我不喜欢直接公布答案。')
  assert.equal((await bad.submit({quote:'喜欢直接公布答案。'})).queued,0)
  bad.finish()
  assert.equal(decisionSummary(m,ws).last.status,'rejected')
  assert.equal(all().length,1)
  assert.equal(decisionSummary(m,ws).pending,0)
})

test('only actual commit produces a nonzero ledger outcome, even for deferred and mixed writes',async t=>{
  const {m,begin,all}=scenario(t,{background:false})
  const h=begin('我平时喜欢做手账。我也是摄影师。')
  const receipt=await h.call({decision:1,save:[{quote:'我平时喜欢做手账。',score:79,kind:'preference',confidence:97},
    {quote:'我也是摄影师。',score:98,kind:'profile',confidence:92}]})
  assert.equal(receipt.queued,2)
  h.finish()
  const before=decisionSummary(m,ws).last
  assert.equal(before.status,'queued')
  assert.equal(all().length,1)
  m.flush(true)
  assert.equal(all().length,2)
  assert.equal(decisionSummary(m,ws).last.status,'written')
  const next=begin('我也是摄影师。我明天出差。')
  const mixed=await next.call({save:[{same:1,quote:'我也是摄影师。'},{kind:'plan',confidence:96,score:90,quote:'我明天出差。',until:'tomorrow'}]})
  assert.deepEqual(mixed.decision,[1,3])
  next.finish()
  assert.deepEqual(decisionSummary(m,ws).last.codes,[1,3])
})

test('a missing decision can later be recovered from a verified original without double review',async t=>{
  const {m,begin,all}=scenario(t)
  const q='我上次打版花了六个小时。'
  begin(q).finish()
  assert.equal(decisionSummary(m,ws).pending,1)
  const read=begin('那次打版多久？')
  await read.call({level:5,query:'T1'})
  assert.equal((await read.submit({quote:q})).queued,0)
  read.finish()
  assert.equal(decisionSummary(m,ws).pending,1)
  assert.equal(all().length,0)
  const h=begin('那次打版多久？请补记这段经历。')
  await h.call({level:5,query:'T1'})
  await h.submit({quote:q})
  h.finish()
  assert.equal(all().length,1)
  assert.equal(decisionSummary(m,ws).pending,0)
  assert.equal(decisionSummary(m,ws).entries.at(-1).via,'rescue')
})

test('import, opt-outs, unrelated workspaces, interruptions and privacy controls never inflate the queue',async t=>{
  const {begin,m,seed,save,count}=scenario(t)
  seed('我平时喜欢绘画。','普通旧资料。')
  assert.equal(count('rd_decisions'),0)
  for (const q of ['/no-memory 不留记录','这次请不要记住我。','请忘记 M9999','不用参考我的历史。','不要用工具']) begin(q).finish()
  const h=begin('我的工作是剪辑视频。')
  h.state.interrupted=true
  h.finish()
  assert.equal(count('rd_decisions'),0)
  begin('密码是 abcdef1234567890').finish()
  assert.equal(decisionSummary(m,ws).pending,0)
  begin('我正在学习用户研究。',{workspace:other}).finish()
  assert.equal(decisionSummary(m,other).pending,1)
  assert.equal(decisionSummary(m,ws).pending,0)
  await save('我喜欢打水球。',{kind:'preference'})
  const id=m.sql('SELECT id FROM rd_facts WHERE body=?').get('我喜欢打水球。').id
  m.forget(id,ws)
  assert.ok(!decisionSummary(m,ws).entries.some(x=>x.codes.includes(1)))
  m.purge(id,ws,m.previewRemoval(id,ws).version)
  assert.equal(m.sql("SELECT count(*) n FROM rd_decisions d JOIN rd_hidden h ON d.turn_id=h.turn_id").get().n,0)
})
