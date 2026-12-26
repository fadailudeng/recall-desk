import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { zstdDecompressSync } from 'node:zlib'
import { workspaceKey, textOf } from './messages.js'
import { privateTurn, forgetIntent } from './extract.js'
import { blocked } from './privacy.js'

export const sessionsRoot=(custom='')=>resolve(custom || join(process.env.DSH_HOME || join(homedir(),'.dsh'),'sessions'))

function findLogs(root,totals,cancel) {
  const logs = []
  const directories = [root]
  while (directories.length && !cancel()) {
    const directory = directories.pop()
    let latest
    let entries
    try { entries=readdirSync(directory,{withFileTypes:true}) }
    catch(error) {
      if (directory===root) throw error
      totals.failedFolders++
      continue
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        directories.push(join(directory, entry.name))
        continue
      }
      if (!entry.isFile()) continue
      const match = /^session(?:\.v(\d+))?\.jsonl(\.zstd)?$/.exec(entry.name)
      if (!match) continue
      const version = Number(match[1] ?? 1)
      const compressed = Boolean(match[2])
      if (!latest || version > latest.version || (version === latest.version && compressed && !latest.compressed)) {
        latest = { path: join(directory, entry.name), version, compressed }
      }
    }
    if (latest) logs.push(latest)
  }
  return logs
}

function* decodeFrames(input) {
  // DSH can append several zstd frames to one file. Node decodes one frame per call.
  while (input.length) {
    const { buffer, engine } = zstdDecompressSync(input, { info: true })
    if (engine.bytesWritten <= 0 || engine.bytesWritten > input.length) {
      throw new Error('Unexpected zstd frame length')
    }
    yield buffer
    input = input.subarray(engine.bytesWritten)
  }
}

function* readEvents(log) {
  const input = readFileSync(log.path)
  const decoder = new StringDecoder('utf8')
  let tail = ''
  for (const chunk of log.compressed ? decodeFrames(input) : [input]) {
    const lines = (tail + decoder.write(chunk)).split('\n')
    tail = lines.pop()
    for (const line of lines) {
      if (line.trim()) yield JSON.parse(line.trim())
    }
  }
  tail += decoder.end()
  if (tail.trim()) yield JSON.parse(tail.trim())
}

function readSession(log,cancel) {
  let header
  let title = ''
  let turn
  let openTurns = 0
  const records = []

  for (const event of readEvents(log)) {
    if (cancel()) return
    if (!header) {
      if (event?.type !== 'session' || typeof event.id !== 'string' || !event.id) {
        throw new Error('Invalid DSH session header')
      }
      header = event
      if (header.origin === 'subagent') return { subagent: true }
      continue
    }
    const { type, data } = event
    if (type === 'session/title' && typeof data?.title === 'string') {
      title = data.title.trim()
    } else if (type === 'turn/start' && Number.isSafeInteger(data?.turn) && data.turn > 0) {
      if (turn) openTurns += 1
      turn = { number: data.turn, time:event.time, user: [], assistant: [], interrupted: false }
    } else if (turn && type === 'user/message' && (event.surfaceOp === 'append' || event.surfaceOp == null)) {
      if (data?.source?.kind === 'user' || (log.version < 3 && data?.source == null)) {
        const text = textOf(data)
        if (text) turn.user.push(text)
      }
    } else if (turn && type === 'assistant/message' && data?.turn === turn.number
        && (event.surfaceOp === 'append' || event.surfaceOp == null)) {
      const text = textOf(data.message)
      if (text) turn.assistant.push(text)
      if (data.interrupted) turn.interrupted = true
    } else if (turn && type === 'turn/end' && data?.turn === turn.number) {
      if (turn.user.length || turn.assistant.length) {
        records.push({
          turn: turn.number,
          time: Number.isSafeInteger(turn.time) ? turn.time : Number.isSafeInteger(event.time) ? event.time : (header.createdAt ?? 0),
          question: turn.user.join('\n\n'),
          reply: turn.assistant.join('\n\n'),
          interrupted: turn.interrupted || !turn.assistant.length
            || data.reason?.kind === 'aborted' || data.reason?.kind === 'error',
        })
      }
      turn = undefined
    }
  }

  if (!header) throw new Error('Missing DSH session header')
  const workspace = workspaceKey(header.cwd)
  if (!workspace) throw new Error('Missing DSH workspace')
  return {
    workspace,records: records.map(record => ({ ...record, session: header.id, workspace, title })),
    openTurns: openTurns + Number(Boolean(turn)),
  }
}

export const newTotals=()=>({
  sessionLogs:0,scanned:0,subagentSessions:0,sessionsWithText:0,emptySessions:0,
  insertedTurns:0,existingTurns:0,questionOnly:0,replyOnly:0,openTurns:0,failedLogs:0,
  skippedPrivate:0,indexedTurns:0,otherWorkspaces:0,failedFolders:0,workspaces:0,
  insertedSessions:0,blockedTurns:0
})

// Both the desktop action and CLI use the same import path. Completed batches
// are immediately useful, with private-turn checks and indexing in the same
// transaction as the archive insert. A retry skips the committed turn numbers.
export function importHistory(mem,root,{workspace='',cancel=()=>false,report=()=>{},logError=()=>{}}={}) {
  const totals=newTotals(),spaces=new Set()
  const send=phase=>report({phase,...totals})
  const check=()=>{
    if (!mem.reload().archiveText) throw Object.assign(new Error('Archive disabled'),{code:'ARCHIVE_DISABLED'})
  }
  check()
  send('scanning')
  const logs=findLogs(root,totals,cancel)
  totals.sessionLogs=logs.length
  send('importing')
  while (!cancel()) {
    check()
    const n=mem.sync(64)
    totals.indexedTurns+=n
    if (n<64) break
    send('importing')
  }
  for (const [index,log] of logs.entries()) {
    if (cancel()) break
    try {
      const session=readSession(log,cancel)
      if (!session || cancel()) break
      if (session.subagent) {totals.subagentSessions++;continue}
      if (workspace && session.workspace!==workspace) {totals.otherWorkspaces++;continue}
      totals.openTurns+=session.openTurns
      if (!session.records.length) {totals.emptySessions++;continue}
      const visible=session.records.filter(r=>!privateTurn(r.question) && !forgetIntent(r.question))
      totals.skippedPrivate+=session.records.length-visible.length
      totals.sessionsWithText++
      let addedHere=false
      for (let i=0;i<visible.length && !cancel();i+=32) {
        const rows=visible.slice(i,i+32)
        check()
        const written=mem.archive.transaction(()=>{
          const first=rows[0]
          if (first.title && (visible.length!==session.records.length || blocked(mem,first.workspace,[first.title]))) {
            for (const row of rows) row.title=''
          }
          const before=mem.sql('SELECT coalesce(max(id),0) id FROM turns').get().id
          const added=mem.archive.recordBatch(rows)
          const indexed=added?mem.importAll():0
          const hidden=added?mem.sql('SELECT count(*) n FROM rd_hidden WHERE turn_id>?').get(before).n:0
          return {added,indexed,hidden}
        })
        spaces.add(session.workspace)
        totals.workspaces=spaces.size
        if (written.added && !addedHere) {totals.insertedSessions++;addedHere=true}
        totals.insertedTurns+=written.added
        totals.existingTurns+=rows.length-written.added
        totals.blockedTurns+=written.hidden
        totals.indexedTurns+=written.indexed
        totals.questionOnly+=rows.filter(r=>!r.reply).length
        totals.replyOnly+=rows.filter(r=>!r.question).length
        send('importing')
      }
    } catch (error) {
      if (error.code==='ARCHIVE_DISABLED') throw error
      totals.failedLogs++
      logError(index+1,error.code??error.name)
    } finally {
      if (!cancel()) totals.scanned++
      send('importing')
    }
  }
  const result={phase:cancel()?'cancelled':totals.failedLogs||totals.failedFolders?'partial':'done',...totals}
  report(result)
  return result
}
