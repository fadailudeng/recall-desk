import { privateTurn, noRecall, ackOnly, forgetIntent, safe, banter } from './extract.js'

export const ACTIONS=['不记','新增','更新','重复']
export const actionCode=item=>item.replace?2:item.same?3:1
export const uniqueCodes=items=>[...new Set(items.map(actionCode))].sort()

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

export async function* receiptStream(stream,turn) {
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

export function decisionHook(ctx,mem,byId) {
  ctx.on('llm/stream',(options,next)=>{
    const turn=!options.purpose && options.sessionId && byId.get(options.sessionId)
    const stream=next()
    if (!turn || turn.forgetHandled || turn.interrupted) return stream
    const question=turn.user.join('\n\n')||turn.claimed||''
    if (!canDecide(mem.cfg,question)) return stream
    return receiptStream(stream,turn)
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
  if (applied.length || pending.length) {
    return record({codes:applied,via:turn.saves?.length?'save':'hash',status:pending.length?'queued':'written'})
  }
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
    status:applied?'written':'rejected',reason:applied?'':'validation'})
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
