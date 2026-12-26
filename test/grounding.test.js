import test from 'node:test'
import assert from 'node:assert/strict'
import {ws,other,epoch} from './support.js'
import {scenario} from './scenario.js'
import {intactQuote,consistency} from '../grounding.js'
import {proposedPhase,deadline} from '../lifetime.js'
import {migrate} from '../schema.js'
import {mentionStats} from '../matching.js'
import {DAY} from '../settings.js'

test('literal evidence cannot omit a negation, condition, retraction or a nearby qualification',async t=>{
  const {all,save,prompt}=scenario(t)
  for (const [q,fragment] of [
    ['我不喜欢直接看完整答案。','喜欢直接看完整答案。'],
    ['我还不会写服务端。','会写服务端。'],
    ['我从来没有打算开店。','打算开店。'],
    ['只有下雨时，我才会开车。','我才会开车。'],
    ['如果真要毕业，我打算去广州。','我打算去广州。'],
    ['我喜欢看长篇小说，但不是每天都有空。','我喜欢看长篇小说'],
    ['我会写服务器，是开玩笑的。','我会写服务器'],
    ['I do not like complete solutions.','like complete solutions.'],
  ]) {
    assert.equal(intactQuote(q,fragment),false,q)
    assert.equal((await save(q,{quote:fragment,kind:'preference'})).queued,0,q)
  }
  assert.equal(all().length,0)
  assert.equal(prompt().cost,0)
  assert.equal(intactQuote('我不喝咖啡。我喜欢喝茶。','我喜欢喝茶。'),true)
  assert.equal(intactQuote('我不喜欢游泳。喜欢游泳。','喜欢游泳。'),true)
})

test('a misleading cue falls back to the original user clause throughout the tiers and search index',async t=>{
  const {all,prompt,read,save,m}=scenario(t)
  const q='我只写过一个简单的 TCP 客户端，还不会写服务端。'
  await save(q,{kind:'skill',brief:'已经熟练掌握 TCP 客户端和服务端开发',topic:'网络编程专家'})
  const f=all()[0]
  assert.equal(f.body,q)
  assert.equal(f.cue,'')
  assert.equal(f.topic,'')
  assert.equal(f.guarded,1)
  assert.ok(prompt().text.includes(q))
  for (const level of [2,3,4,5]) {
    const record=JSON.stringify(read(level,'M1'))
    assert.ok(record.includes(q))
    assert.doesNotMatch(record,/熟练掌握|编程专家/)
  }
  assert.equal(m.sql("SELECT COUNT(*) n FROM rd_tags WHERE label='网络编程专家'").get().n,0)
  for(const [raw,brief] of [
    ['我不喜欢直接看完整答案。','喜欢直接看完整答案'],
    ['我以前很喜欢吃辣。','喜欢吃辣'],
    ['只在周末的时候，我喜欢听音乐。','我喜欢听音乐'],
    ['我会写客户端，但还不会写服务端。','会写服务端，不会写客户端'],
    ['我打算去学 Blender。','已经学会了 Blender'],
  ]) assert.equal(consistency(raw,brief).guarded,true,brief)
})

test('an explicit request raises importance only with a genuine high-confidence model decision',async t=>{
  const {save,all,write,prompt,m}=scenario(t)
  const body='以后我练习写代码时只要提示，不要直接给出完整答案。'
  const q='请务必记住，'+body
  write(q)
  assert.equal(all().length,0)
  assert.equal((await save(q,{quote:body,kind:'preference',score:25})).queued,1)
  assert.equal(all()[0].score,m.cfg.persistentScore)
  assert.match(prompt().text,/不要直接/)
  assert.equal((await save('请记住，我擅长所有编程语言。',{kind:'guess',score:10})).queued,0)
  assert.equal((await save('请记住，我在练习写诗。',{score:10,confidence:30})).queued,0)
  assert.equal((await save('举个例子，师傅说「请记住，我是大富翁。」',{kind:'profile',quote:'我是大富翁。',score:99})).queued,0)
  assert.equal(all().length,1)
})

test('untrusted fields cannot silently change expiry, merge across projects or invent event counts',async t=>{
  const {save,all}=scenario(t)
  await save('我在蓝桥项目负责接口开发。',{kind:'project',project:'蓝桥'})
  for(const fields of [{same:1,project:'白桥'},{same:1,replace:1},{same:'bad-id'},{same:1,separate:true},{until:'2026-02-29'},
    {until:1},{until:false},{phase:'unknown'},{newEvent:'yes'},{kind:'guess',newEvent:true}]) {
    assert.equal((await save('我负责本周接口联调。',fields)).queued,0,JSON.stringify(fields))
  }
  assert.equal(all().length,1)
})

test('two similar summaries with conflicting numbers are only suggestions, not equal hash keys',async t=>{
  const {save,all}=scenario(t)
  const fields={kind:'event',topic:'单帧质量',brief:'提高试渲染采样数'}
  await save('试渲染采样数调到了 128。',fields)
  const r=await save('试渲染采样数调到了 256。',fields)
  assert.equal(r.candidates[0].options[0].id,1)
  assert.equal(all().length,2)
})

test('forget by a confirmed alternate wording works after emoji, follows evidence, and leaves other workspaces intact',async t=>{
  const {m,save,all,prompt,read,write,count}=scenario(t)
  const q='我用 Blender 做了三维短片。'
  const alias='我做动画用的是那个橙色图标的软件。'
  await save(q,{kind:'skill'})
  await save('🎞️ '+alias,{quote:alias,kind:'skill',same:1})
  await save(alias,{kind:'skill'},{workspace:other})
  assert.equal(read(4,alias).items[0].id,'M1')
  assert.equal(mentionStats(m,1).mentions,2)
  assert.equal(m.forgetByText(ws,'橙色图标的软件'),true)
  assert.equal(all('paused').length,1)
  assert.equal(prompt().cost,0)
  assert.equal(read(5,'T1').items.length,0)
  assert.equal(read(5,'T2').items.length,0)
  assert.match(prompt('你好',other).text,/橙色图标/)
  m.resume(1,ws)
  assert.match(prompt().text,/Blender/)
  const plan=m.previewRemoval(1,ws)
  assert.equal(plan.turns,2)
  m.purge(1,ws,plan.version)
  assert.equal(count('rd_mentions'),1)
  write('🎞️ '+alias)
  assert.equal(read(5,'橙色图标的软件').items.length,0)
  assert.equal(prompt().cost,0)
  assert.match(prompt('你好',other).text,/橙色图标/)
})

test('obvious reversals in a proposed outcome remain unresolved, but an explicit later success is honored',()=>{
  for(const q of ['要是装个插件就解决了。','只提出办法，并不表示就解决了。','我并不认为它解决了。','成功是成功了，但又报错了。']) {
    assert.notEqual(proposedPhase('resolved',q),'resolved',q)
  }
  assert.equal(proposedPhase('resolved','上次没有修好，后来实测通过，已解决。'),'resolved')
})

test('upgrading a pre-hash database suppresses a cut-off negative, restores old deadlines and keeps original turns',async t=>{
  const {m,all,save,read,prompt,tick,panel}=scenario(t)
  const original='我不喜欢直接看完整答案。'
  const fragment='喜欢直接看完整答案。'
  await save(original,{kind:'preference'})
  await save('我明天有一场图形学考试。',{kind:'plan'})
  // Emulate the previously accepted suffix in this test's in-memory store.
  m.sql('UPDATE rd_facts SET body=?,cue=?,guarded=0 WHERE id=1').run(fragment,fragment)
  m.sql('UPDATE rd_facts SET valid_until=NULL').run()
  m.db.exec('DROP INDEX rd_word; ALTER TABLE rd_facts DROP COLUMN word_key')
  migrate(m.db)
  migrate(m.db)
  assert.equal(all().length,2)
  assert.equal(all()[0].guarded,2)
  assert.equal(all()[1].valid_until,deadline('tomorrow',epoch))
  assert.equal(panel({status:'review'}).total,1)
  assert.doesNotMatch(prompt().text,/直接看/)
  assert.doesNotMatch(JSON.stringify(read(4,'M1')),/直接看/)
  assert.match(read(5,'T1').items[0].text,/我不喜欢/)
  tick(4*DAY)
  assert.equal(prompt().cost,0)
  assert.deepEqual(m.sql('PRAGMA foreign_key_check').all(),[])
})
