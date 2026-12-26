import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture,ws,other,epoch } from './support.js'
import { trace,lookup,turnId,userHits } from '../retrieval.js'
import { tokens } from '../settings.js'

test('a follow-up with no project repeats the original search and reads adjacent reasons only on demand',t=>{
  const {seed,ask}=fixture(t)
  seed(['请记住，风铃项目的每周归档格式确定为 ZIP。',{session:'wind',note:'风铃项目仍用 ZIP。'}],
    ['补充，里面有很多 Linux 启动脚本。',{session:'wind',turn:2}],
    ['更正一下，风铃项目的归档改用 tar.gz。',{session:'wind',turn:3}],
    ['原因是 ZIP 解压时执行权限经常丢失，故障单编号是 WR-6429。',{session:'wind',turn:4}],
    ['因为别的项目存在另一种问题，故障单编号是 ABC-99。',{session:'other'}])
  const first=ask('风铃项目现在的每周归档格式是什么？')
  assert.match(first.text,/tar\.gz/)
  assert.doesNotMatch(first.text,/WR-6429|ZIP|ABC-99/)
  const second=ask('当时为什么改成这样？请给出具体原因、故障单编号和源回合。',first)
  assert.match(second.text,/WR-6429/)
  assert.match(second.text,/执行权限/)
  assert.doesNotMatch(second.text,/ABC-99/)
  assert.match(second.text,/"session":"wind","turn":4/)
  assert.ok(second.rounds>=1 && second.rounds<=2)
  assert.equal(second.turns.length,new Set(second.turns).size)
})

test('raw-only correction in a separate session is recovered through an alias, with no summary or repeated subject in the follow-up',t=>{
  const {m,seed,ask,all}=fixture(t)
  m.saveProject({workspace:ws,name:'织锦',aliases:['LoomLake'],goal:'保留原始图层'})
  seed(['请记住，织锦项目归档格式采用 ZIP。',{session:'old',note:'织锦项目归档始终选择 ZIP。'}])
  m.configure({automaticMemory:false})
  seed(['补一条更正，LoomLake 导出改用 7z。',{session:'late'}],
    ['因为图层多，原压缩程序超过上限会报错，故障单是 LK-998。',{session:'late',turn:2}],
    ['不相关的月饼项目归档改为 rar。',{session:'noise'}],
    ['因为保存速度慢，所以替换。',{session:'noise',turn:2}],
    ['织锦项目归档最终使用 LINK-PRIVATE。',{workspace:other,session:'outside'}])
  assert.equal(all().some(x=>x.body.includes('7z')),false)
  m.configure({automaticMemory:true})
  const a=ask('织锦项目设置的归档格式是什么？')
  const b=ask('后来为什么改了？能再展开说说吗？',a)
  for(const word of ['ZIP','7z','LK-998','原压缩程序']) assert.ok(b.text.includes(word),word)
  assert.doesNotMatch(b.text,/月饼|速度慢|LINK-PRIVATE/)
  assert.ok(b.rounds<=2)
  assert.equal(all().some(x=>x.body.includes('7z')),false)
})

test('coverage drives expansion, not just the number of hits, and budgets apply to the evidence actually shown',t=>{
  const {seed,m,all}=fixture(t)
  seed(['请记住，月台项目的归档格式确定为 ZIP。',{session:'platform'}],
    ['收到。',{session:'platform',turn:2}],
    ['还有一件事。',{session:'platform',turn:3}],
    ['原因是部分旧电脑不支持别的格式。编号为 PP-402。',{session:'platform',turn:4}])
  const args={workspace:ws,query:'选择这个格式的原因和编号？',facts:[all()[0].id]}
  const out=trace(m,args)
  assert.ok(out.evidence.some(e=>e.user.includes('PP-402')))
  assert.ok(out.evidence.some(e=>e.user.includes('ZIP')))
  assert.deepEqual(out.gaps,[])
  assert.ok(out.rounds<=2)
  assert.equal(out.ids.length,new Set(out.ids).size)
  assert.ok(tokens(JSON.stringify(out.evidence))<=m.cfg.readingBudget)
  const none=trace(m,{...args,budget:10})
  assert.equal(none.evidence.length,0)
  assert.match(none.gaps.join(''),/理由/)
  assert.match(none.gaps.join(''),/编号/)
  assert.equal(none.stop,'阅读预算不足')
  m.configure({extraSearches:0})
  const short=trace(m,args)
  assert.equal(short.rounds,0)
  assert.match(short.gaps.join(''),/理由/)
})

test('agent-proposed complementary queries retrieve original evidence and keep initial hits',t=>{
  const {m,seed}=fixture(t)
  seed(['上次设置的接口叫玄鹤。',{session:'a'}],['只有归燕适配器能处理 RFC-7321。',{session:'b'}],['别的适配器。',{session:'c'}])
  const base={workspace:ws,query:'玄鹤的对应编号是什么？'}
  const a=trace(m,base),b=trace(m,{...base,queries:['归燕']})
  assert.ok(a.evidence.some(r=>r.session==='a'))
  assert.ok(b.evidence.some(r=>r.session==='b'))
  assert.ok(b.evidence.some(r=>r.session==='a'))
  assert.equal(b.evidence.some(r=>r.session==='c'),false)
})

test('search is speaker aware. It keeps user, note, and assistant attribution, and filters interrupted answers',t=>{
  const {m,seed}=fixture(t)
  seed(['我是一个舞台布景设计师，你有什么入门的建议吗？',{session:'artist',reply:'这是建议。',note:'这是附注。'}])
  for(let i=0;i<60;i++)seed(['好的。',{session:'junk'+i,reply:'你知道我是做什么的吗，布景设计。'}])
  seed(['收到。',{session:'abort',reply:'PRIVATE-INTERRUPTED',interrupted:true}])
  const query='你知道我是做什么的吗'
  const id=turnId(m,ws,'artist',1)
  assert.ok(userHits(m,ws,'布景设计').includes(id))
  assert.equal(lookup(m,{workspace:ws,query})[0],id)
  const found=trace(m,{workspace:ws,query}).evidence.find(e=>e.session==='artist')
  assert.match(found.user,/舞台布景设计师/)
  assert.equal(found.note,'这是附注。')
  assert.equal(found.assistant,'这是建议。')
  assert.ok(!lookup(m,{workspace:ws,query:'PRIVATE-INTERRUPTED'}).includes(turnId(m,ws,'abort',1)))
})

test('same project, newer change, independent keywords and a distracting neighbor',t=>{
  const {seed,m,ask}=fixture(t)
  seed(['请记住，星桥项目端口采用 6001。',{session:'old',time:epoch-1e6}])
  m.configure({automaticMemory:false})
  seed(['星桥项目端口更正为 6712。',{session:'next'}],
    ['铃兰项目的数据库改为 Cassandra。',{session:'next',turn:2}],
    ['原因是星桥项目原端口被占用，工单 SB-681。',{session:'next',turn:3}])
  m.configure({automaticMemory:true})
  const r=ask('星桥项目端口究竟怎么改的，为什么？')
  assert.match(r.text,/6712/)
  assert.match(r.text,/SB-681/)
  assert.doesNotMatch(r.text,/Cassandra/)
})
