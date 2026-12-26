import { privateTurn, noRecall, ackOnly, forgetIntent, safe, banter, readOnlyTurn } from './extract.js'

import { UNCERTAIN } from './events.js'

export const ACTIONS=['不记','新增','更新','重复']
export const actionCode=item=>item.replace?2:item.same?3:1
export const uniqueCodes=items=>[...new Set(items.filter(x=>x.eventType!==UNCERTAIN).map(actionCode))].sort()

export function canDecide(cfg,question) {
  return cfg.mode==='agent' && cfg.toolAccess!=='off' && cfg.automaticMemory && cfg.archiveText &&
    !!question && !privateTurn(question) && !forgetIntent(question) && (!noRecall(question)||ackOnly(question)) &&
    !/(?:不要|不用|别|禁止|请勿)(?:再|去)?(?:调|使)?用(?:任何|其他|记忆|搜索)?工具|no tools|without tools|\[\[RD/i.test(question)
}

// Only a reserved, leading seven-character marker has control meaning.
// Wait for a possible split marker, then immediately stream all normal text.
// Do not inspect or rewrite other kinds of content blocks.
const marks=Array.from({length:10},(_,n)=>'[[RD'+n+']]')
function splitHead(text,end=false) {
  const raw=text.replace(/^[ \t\r\n]{0,3}/,'')
  if (!end && marks.some(m=>m.startsWith(raw))) return null
  const code=marks.indexOf(raw.slice(0,7))
  if (code<0) return {text}
  const tail=raw.slice(7)
  if (!end && /^(?:\r?\n)?\r?$/.test(tail)) return null
  return {code:code<4?code:null,text:tail.replace(/^(?:\r?\n){1,2}|^ /,'')}
}

async function* markerStream(stream,turn) {
  let index,buffer='',held,reported,done=false
  // A failed/retried request must not lend its code to the successful one.
  turn.replyCode=undefined
  for await (const chunk of stream) {
    const delta=chunk.type==='text-delta'
    const end=chunk.type==='block-end' && chunk.block?.type==='text'
    if (index===undefined && (delta||end)) index=chunk.index
    if (delta && chunk.index===index && !done) {
      held=chunk
      buffer+=chunk.text
      const value=splitHead(buffer)
      if (!value) continue
      done=true
      buffer=''
      reported=value.code
      if (value.text) yield {...chunk,text:value.text}
      continue
    }
    if ((end && chunk.index===index) || chunk.type==='finish') {
      if (!done && buffer) {
        const value=splitHead(buffer,true)
        reported=value.code
        if (value.text) yield {...held,text:value.text}
        buffer=''
      }
      done=true
      if (end) {
        const value=splitHead(chunk.block.text,true)
        reported=value.code
        if (reported!==undefined) {
          yield {...chunk,block:{...chunk.block,text:value.text}}
          continue
        }
      } else if (chunk.reason?.kind==='stop') turn.replyCode=reported
    }
    yield chunk
  }
}

// Some models narrate a receipt on a separate line even though no receipt
// was requested in prose. Recognize only the narrow control format. Quoted
// examples, code, prose about memory and explicit discussions pass through.
const labels=['记忆判断','记忆回执','记忆操作']
const heading=/^[ \t]{0,3}(?:[（(【[]\s*)?(?:\*{1,2})?(?:记忆判断|记忆回执|记忆操作)(?:\*{1,2})?\s*[:：]\s*(?:\*{1,2})?\s*/u
const result=/^(?:(?:decision\s*[:=：]?\s*)?[0-3](?!\d)|(?:新增|更新|重复|记录|保存|跳过|不记)(?:\s*\d+\s*条|[（(，,。]|$))/i
const requested=/记忆(?:判断|回执|操作)|\bdecision\b|控制标记|回执格式|原样输出|逐字复述/i
function possible(line) {
  const start=line.replace(/^[ \t]{0,3}(?:[（(【[]\s*)?(?:\*{1,2})?/u,'')
  return labels.some(label=>label.startsWith(start)||start.startsWith(label))
}

// Delay at most one possible control line and two line endings. Ordinary
// tokens are released immediately. The same parser runs on final text blocks.
function receiptLines() {
  let prefix='',pass=false,gaps=[],fence='',removed=false,cr=''
  return (text,end=false)=>{
    let out=''
    text=cr+text
    cr=''
    if (!end && text.endsWith('\r')) {cr='\r';text=text.slice(0,-1)}
    const fragments=text.split(/(?<=\n)/)
    for(let i=0;i<fragments.length;i++){
      const fragment=fragments[i]
      const newline=fragment.endsWith('\r\n')?'\r\n':fragment.endsWith('\n')?'\n':''
      const complete=newline || end && i===fragments.length-1
      const line=prefix+fragment
      prefix=''
      const body=newline?line.slice(0,-newline.length):line
      if(!pass){
        const marker=body.trimStart().slice(0,3)
        const delimiter=marker==='```'||marker==='~~~'
        if (!complete && body.length<384 && (!body.trim()||/^(?:`{1,2}|~{1,2})$/.test(marker) || !fence&&possible(body))) {
          prefix=body
          continue
        }
        if (delimiter && (!fence || marker===fence)) fence=fence?'':marker
        const match=!fence && body.length<384 && heading.exec(body)
        if (match && result.test(body.slice(match[0].length))) {
          removed=true
          continue
        }
        if(removed && !body.trim())continue
      }
      if (body) {
        out+=gaps.join('')+body
        gaps=[]
        removed=false
      }
      if (newline) {
        gaps.push(newline)
        if (gaps.length>2) out+=gaps.shift()
      }
      pass=!complete
    }
    if (end && !removed) out+=gaps.join('')
    return out
  }
}
export async function* receiptStream(stream,turn,question='') {
  const marked=markerStream(stream,turn)
  if (requested.test(question)) {yield* marked;return}
  const open=new Map()
  for await (const chunk of marked) {
    if (chunk.type==='text-delta') {
      if (!open.has(chunk.index)) open.set(chunk.index,{filter:receiptLines(),delta:chunk})
      const state=open.get(chunk.index)
      state.delta=chunk
      const text=state.filter(chunk.text)
      if (text) yield text===chunk.text?chunk:{...chunk,text}
      continue
    }
    if (chunk.type==='block-end' && chunk.block?.type==='text') {
      const state=open.get(chunk.index)
      if (state) {
        const tail=state.filter('',true)
        if (tail) yield {...state.delta,text:tail}
        open.delete(chunk.index)
      }
      const text=receiptLines()(chunk.block.text,true)
      yield text===chunk.block.text?chunk:{...chunk,block:{...chunk.block,text}}
      continue
    }
    if (chunk.type==='finish') {
      for (const {filter,delta} of open.values()) {
        const text=filter('',true)
        if (text) yield {...delta,text}
      }
      open.clear()
    }
    yield chunk
  }
}

export function decisionHook(ctx,mem,byId) {
  ctx.on('llm/stream',(options,next)=>{
    const turn=!options.purpose && options.sessionId && byId.get(options.sessionId)
    const stream=next()
    if (!turn || turn.forgetHandled || turn.interrupted) return stream
    const question=turn.user.join('\n\n')||turn.claimed||''
    if (!canDecide(mem.cfg,question)) return stream
    return receiptStream(stream,turn,question)
  })
}

export function writeDecision(mem,row,{codes=[],via='none',status,reason='',reported}) {
  // One compact ledger entry per eligible *new* turn. No raw text here.
  mem.sql(`INSERT INTO rd_decisions(turn_id,workspace,codes,via,status,reason,updated)
    VALUES (?,?,?,?,?,?,?) ON CONFLICT(turn_id) DO UPDATE SET codes=excluded.codes,
    via=excluded.via,status=excluded.status,reason=excluded.reason,updated=excluded.updated,
    lease='',lease_until=0 WHERE rd_decisions.workspace=excluded.workspace`)
    .run(row.id,row.workspace,JSON.stringify([...new Set(codes)].sort()),via,status,reason,mem.clock())
  if (reported?.length) mem.sql('UPDATE rd_decisions SET reported=? WHERE turn_id=? AND workspace=?')
    .run(JSON.stringify(reported),row.id,row.workspace)
}

// A nonzero code alone is not permission or evidence to insert anything.
// Actual validated saves take priority over a contradictory text tag.
export function finishDecision(mem,row,turn,applied,pending,framed) {
  if (!canDecide(mem.cfg,row.question) || turn.interrupted || turn.forgetHandled) return
  const reported=turn.reported?.size?[...turn.reported]:turn.replyCode!=null?[turn.replyCode]:[]
  const record=data=>writeDecision(mem,row,{...data,reported})
  if (readOnlyTurn(row.question)) return record({codes:[0],via:'read',status:'skip',reason:'question'})
  const uncertain=turn.saves?.some(x=>x.eventType===UNCERTAIN)
  if (applied.length || pending.length) {
    return record({codes:applied,via:turn.saves?.length?'save':'hash',status:pending.length?'queued':'written',
      reason:uncertain?'event':''})
  }
  if (uncertain) return record({via:'save',status:'uncertain',reason:'event'})
  if (turn.saves?.length || turn.invalidSave) {
    return record({via:'save',status:'rejected',reason:'validation'})
  }
  if (turn.replyCode===0 || turn.toolCode===0) {
    return record({codes:[0],via:turn.toolCode===0?'tool':'reply',status:'skip'})
  }
  const limited=framed || !safe(row.question) || banter(row.question) || row.question.length>900
  const reason=limited?'restricted':turn.replyCode!=null||turn.toolCode!=null?'incomplete':'missing'
  record({status:limited?'excluded':'review',reason})
}

export function completeQueued(mem,row,codes) {
  const old=mem.sql("SELECT * FROM rd_decisions WHERE turn_id=? AND status='queued'").get(row.id)
  if (!old) return
  const applied=mem.sql("SELECT 1 FROM rd_origins WHERE turn_id=? AND speaker<>'reason' LIMIT 1").get(row.id)
  writeDecision(mem,row,{codes:applied?[...JSON.parse(old.codes),...codes]:[],via:old.via,
    status:applied?'written':'rejected',reason:old.reason==='event'?'event':applied?'':'validation'})
}

export function decisionSummary(mem,ws) {
  const entries=mem.sql(`SELECT d.turn_id,d.status,d.reason,d.via,d.codes,d.reported,t.time FROM rd_decisions d
    JOIN turns t ON t.id=d.turn_id WHERE d.workspace=? AND d.turn_id NOT IN (SELECT turn_id FROM rd_hidden)
    ORDER BY d.turn_id DESC LIMIT 12`).all(ws)
    .map(r=>({...r,codes:JSON.parse(r.codes),reported:JSON.parse(r.reported||'[]')}))
  const queue=mem.sql(`SELECT count(*) n FROM rd_decisions WHERE workspace=? AND status='review'
    AND turn_id NOT IN (SELECT turn_id FROM rd_hidden)`).get(ws)
  return {last:entries[0]||null,entries,pending:queue.n}
}
