import test from 'node:test'
import assert from 'node:assert/strict'
import {receiptStream} from '../decisions.js'
const stop={type:'finish',reason:{kind:'stop'}}
const delta=(text,index=1)=>({type:'text-delta',text,index})
const block=(text,index=1)=>({type:'block-end',block:{type:'text',text},index})
const usage={type:'usage',usage:{inputTokens:50}}
async function check(text,expected,prompt='',code) {
  const variants=[[...text],...[...Array(text.length+1).keys()].map(i=>[text.slice(0,i),text.slice(i)])]
  for(const parts of variants){
    const state={}
    const events=[...parts.map(x=>delta(x)),block(text),usage,stop]
    const result=await Array.fromAsync(receiptStream(events,state,prompt))
    assert.equal(result.filter(x=>x.type==='text-delta').map(x=>x.text).join(''),expected,JSON.stringify(parts))
    assert.equal(result.find(x=>x.type==='block-end').block.text,expected)
    assert.equal(events.at(-3).block.text,text)
    assert.equal(state.replyCode,code)
    assert.equal(result.at(-2),usage)
  }
}
test('standalone status paragraphs before and after the actual answer are held at all possible splits',async()=>{
  const opening='记忆判断：新增 1 条（进度查看问题，状态 open），与你常用的设备（M3）是不同的两件事，因此不再合并。'
  const tail='（记忆判断：decision 0，本轮用户没有提供需要记录的个人信息。）'
  await check(opening+'\n\n可以用手机查看进度。','可以用手机查看进度。')
  await check('不知道。\n\n'+tail,'不知道。')
  await check('不知道。\r\n\r\n'+tail,'不知道。')
  await check(opening+'\r\n\r\n第一句\r\n第二句','第一句\r\n第二句')
  await check('[[RD0]]\n不知道。\n'+tail,'不知道。','',0)
  await check('**记忆判断**：更新 1 条\n已改好。','已改好。')
  await check('记忆回执：decision=1\n\n第一行\n第二行','第一行\n第二行')
})
test('all code examples, literals and explicit explanations remain intact',async()=>{
  for(const text of ['记忆判断很重要。','这个词叫“记忆判断：decision 0”。','记忆判断：这是对隐私的讨论。','记忆回执如何查看？','记忆判断：2026年',
    '> 记忆判断：新增 1 条','正常答案\n\n\n和一段代码\n```text\n记忆判断：新增 1 条\n```',
    '~~~\n（记忆判断：decision 0）\n~~~','普通语言提到 M3 型号和 decision 0。','记忆','[记忆判断](https://example.com)',' (前缀)\n**记忆**\n']){
    await check(text,text)
  }
  const literal='记忆判断：新增 1 条'
  await check(literal,literal,'解释记忆判断，原样输出下面这行。')
})
test('a narrated decision does not authorize a write, a skip, or mutate other block types',async()=>{
  const reasoning={type:'reasoning-delta',index:0,text:'记忆判断：decision 0'}
  const tool={type:'tool-call-delta',name:'other',index:2,argumentsDelta:'记忆判断：decision 0'}
  const t={}
  const input=[reasoning,delta('正文'),block('正文'),tool,delta('记忆判断：decision 0',3),block('记忆判断：decision 0',3),stop]
  const output=await Array.fromAsync(receiptStream(input,t))
  assert.equal(output[0],reasoning)
  assert.ok(output.includes(tool))
  assert.equal(output.filter(e=>e.type==='text-delta').map(x=>x.text).join(''),'正文')
  assert.equal(t.replyCode,undefined)
})
test('ordinary text is streamed before the end; incomplete prefixes survive stop-only streams',async()=>{
  const it=receiptStream([delta('第一段'),delta('\n记忆'),stop],{})
  assert.equal((await it.next()).value.text,'第一段')
  assert.equal((await it.next()).value.text,'\n记忆')
  assert.equal((await it.next()).value,stop)
  const out=await Array.fromAsync(receiptStream([block('收到。\n（记忆判断：decision 1）'),stop],{}))
  assert.equal(out[0].block.text,'收到。')
})
