// Reproducible scale and budget check. No credentials, private logs or model use.
import assert from 'node:assert/strict'
import { fixture,ws,epoch } from './support.js'
import { DAY,tokens } from '../settings.js'
import { compose } from '../context.js'
import { lookup } from '../retrieval.js'

const size=Number(process.argv[2]||10000)
if (!Number.isInteger(size)||size<1000||size>100000) throw new RangeError('Choose 1000 to 100000 turns')
const {a,m,count}=fixture(null)
const questions=[
  i=>'能不能解释一下第 '+i+' 道排序练习的提示？',
  i=>'请检查样稿 '+i+' 的标点和错别字。',
  i=>'今天有什么适合周末的小项目？练习 '+i+'。',
  i=>'我试过第 '+i+' 个设定，再看看吧。',
  i=>'今天的清单还缺什么？编号 '+i+'。',
  i=>'再说一下为什么要换这个图标？序号 '+i+'。',
  i=>'Project'+(i%37)+' 项目已实现缩略图导入，修订号 '+i+'。',
  i=>'我已学过色彩设计课的第 '+i+' 个色彩搭配练习。',
  i=>'上一次的归档应该放在哪个目录，第 '+i+' 组？',
  i=>'第 '+i+' 号文件为什么不能读取？',
]
const special=new Map([
  [0,'我是一个独立木版画作者，平时制作套色明信片，有什么工具推荐吗？'],
  [1,'我正在学习 C++ 网络编程，已经写过 TCP 的客户端和服务端。'],
  [2,'我平时用 Blender 制作动画短片。'],
  [3,'上次渲染动画花了三个半小时，等到很晚。'],
  [4,'请记住，山鹊项目的每周归档格式确定为 ZIP。'],
  [5,'更正一下，山鹊项目归档改用 tar.gz。'],
  [6,'因为解压时需要保留执行权限，故障单是 MQ-2294。'],
  [Math.floor(size/2),'我正在学习用水粉画城市夜景。'],
  [size-2,'请记住，近期的学习目标是完成鸟类线稿。'],
  [size-1,'我最喜欢的颜色是靛蓝。'],
])
function generate(i) {
  const question=special.get(i)||questions[i%questions.length](i)
  return {workspace:ws,session:'fake-'+Math.floor(i/50),turn:1+i%50,
    time:Math.round(epoch-(size-i)*900*DAY/size),question,interrupted:false,note:'',
    reply:special.has(i)?'好。':'第 '+i+' 轮的合成答复，示例说明，不能当作用户的个人身份或项目决定。'}
}
const ms=n=>Math.round(n*10)/10
const percentile=(a,f)=>ms([...a].sort((x,y)=>x-y)[Math.ceil(f*a.length)-1])
const results={}
try {
  const start=performance.now()
  for(let i=0;i<size;i+=250) a.recordBatch(Array.from({length:Math.min(250,size-i)},(_,j)=>generate(i+j)))
  results.archiveMs=ms(performance.now()-start)
  const old=a.db.prepare('PRAGMA page_count').get().page_count
  const begin=performance.now(),slices=[]
  let n
  do {
    const now=performance.now()
    n=m.sync(32)
    slices.push(performance.now()-now)
  } while(n===32)
  results.importMs=ms(performance.now()-begin)
  results.importChunkP95Ms=percentile(slices,.95)
  results.turns=count('turns')
  results.sessions=count('sessions')
  results.materialized=count('rd_facts')
  results.legacyMiB=ms(old*a.db.prepare('PRAGMA page_size').get().page_size/1048576)
  results.finalMiB=ms(a.db.prepare('PRAGMA page_count').get().page_count*a.db.prepare('PRAGMA page_size').get().page_size/1048576)
  const cases=[
    ['profile','你知道我是做什么的吗？',['木版画作者','C++','Blender']],
    ['recommend','有没有什么适合我周末做的小项目？',['网络编程','Blender','三个半小时']],
    ['middle','我以前有没有学过水粉画城市夜景？',['水粉画城市夜景']],
    ['latest','我近期的学习目标是什么？',['鸟类线稿']],
    ['plain','冰岛的首都是哪里？',[]],
    ['project','山鹊项目的每周归档格式是什么？',['tar.gz']],
    ['detail','当时为什么改成这样？给出故障单编号。',['MQ-2294','执行权限']],
  ]
  results.cases={}
  let previous={}
  for (const [name,query,wanted] of cases) {
    const samples=[]
    let actual
    for(let i=0;i<10;i++){
      const begin=performance.now()
      actual=compose(m,{workspace:ws,query,previous:name==='detail'?previous:{},session:'new'})
      samples.push(performance.now()-begin)
    }
    previous=actual
    results.cases[name]={p50Ms:percentile(samples,.5),p95Ms:percentile(samples,.95),
      estimatedTokens:actual.cost,facts:actual.facts.length,raw:actual.turns.length,
      hit:wanted.every(word=>actual.text.includes(word)),missing:wanted.filter(word=>!actual.text.includes(word))}
    if (process.env.RECALL_BENCH_VERBOSE) console.error(name,actual.text)
    if(name==='plain') assert.equal(actual.cost,0)
    if(name==='recommend') assert.ok((actual.text.match(/色彩搭配练习/g)||[]).length<=1,'repetitive practice crowded out other topics')
    if(name==='project') assert.doesNotMatch(actual.text,/MQ-2294|ZIP/)
    assert.equal(tokens(actual.text),actual.cost)
    assert.ok(actual.cost<=m.cfg.budget)
  }
  const first=lookup(m,{workspace:ws,query:'你知道我是做什么的吗？'})
  results.profileOriginalRank=first.indexOf(1)+1
  console.log(JSON.stringify(results,null,2))
  assert.equal(results.turns,size)
  for(const [name,r] of Object.entries(results.cases)) assert.equal(r.hit,true,name+' did not retrieve the expected evidence')
  assert.ok(results.profileOriginalRank>0)
  assert.deepEqual(m.sql('PRAGMA foreign_key_check').all(),[])
} finally { a.close() }
