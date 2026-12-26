// Repeatable counterexample from 0.3. No real conversations or remote models.
// Place the same facts in a crowd of numbered, topically similar memories.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { fixture,ws,epoch } from './support.js'
import { compose } from '../context.js'
import { overview,readLevel } from '../tiers.js'
import { tokens } from '../settings.js'

const size=Number(process.argv[2]||10000)
if (!Number.isInteger(size)||size<1000||size>100000||size%100) throw new RangeError('Choose a multiple of 100 between 1000 and 100000')
const target=['我正在学习 C++ 网络编程，已经写过简单的 TCP 客户端和服务端。',
  '我平时用 Blender 制作动画短片。','上次渲染一段短片花了三个多小时，中途出去吃饭都不知道电脑上跑完没有。']
const sample=i=>i%50===15?'我正在学习第 '+i+' 个网络编程练习。':i%50===35?'我正在学习第 '+i+
  ' 个插画创作练习。':i%50===40?'上次渲染花了十分钟，是第 '+i+' 个模型。':'请帮我检查第 '+i+' 道题。'
const keys=['C++','Blender','三个多小时']
const match=o=>keys.filter(k=>o.text.includes(k)).length
const results=[]
for (const position of [0,size/2,size-3]) {
  const {m,a,row}=fixture(null,{mode:'agent'})
  const data=Array.from({length:size},(_,i)=>sample(i))
  data.splice(position,3,...target)
  try {
    const start=performance.now()
    for(let n=0;n<size;n+=100) a.recordBatch(data.slice(n,n+100).map((s,j)=>
      row(s,{session:'test'+Math.floor((n+j)/50),time:epoch-Math.round((size-n-j)*36000000000/size),turn:(n+j)%50+1})))
    m.importAll()
    const ctx={workspace:ws,session:'new',query:'有没有什么适合我周末做的小项目？'}
    const before=compose(m,ctx)
    const timings=[]
    let current
    for(let attempt=0;attempt<12;attempt++) {
      const t=performance.now()
      current=overview(m,ctx)
      timings.push(performance.now()-t)
    }
    const alternate=overview(m,{...ctx,query:'最近想写个小工具练练手，有啥好点子？'})
    const extra=readLevel(m,{...ctx,level:5,query:'以前渲染动画具体用了多久？',remaining:10000-current.cost})
    assert.equal(current.text,alternate.text)
    assert.ok(tokens(current.text)<=500)
    assert.equal(match(current),3,current.text)
    assert.ok(extra.text.includes('三个多小时'),extra.text.slice(0,240))
    const sorted=timings.sort((a,b)=>a-b)
    const round=ms=>Math.round(ms*10)/10
    results.push({size,position:position+1,active:m.sql("SELECT count(*) n FROM rd_facts WHERE status='active'").get().n,
      previous:match(before),current:match(current),alt:match(alternate),tokens:current.cost,
      medianMs:round(sorted[5]),worstMs:round(sorted[11]),totalMs:round(performance.now()-start)})
  } finally { a.close() }
}
console.log(JSON.stringify(results,null,2))
