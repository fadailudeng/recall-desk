import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { zstdDecompressSync } from 'node:zlib'
import { workspaceKey, textOf } from './messages.js'
import { Archive } from './store.js'

function findLogs(root) {
  const logs = []
  const directories = [root]
  while (directories.length) {
    const directory = directories.pop()
    let latest
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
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

function readSession(log) {
  let header
  let title = ''
  let turn
  let openTurns = 0
  const records = []

  for (const event of readEvents(log)) {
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
      turn = { number: data.turn, user: [], assistant: [], interrupted: false }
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
          time: Number.isSafeInteger(event.time) ? event.time : (header.createdAt ?? 0),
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
    records: records.map(record => ({ ...record, session: header.id, workspace, title })),
    openTurns: openTurns + Number(Boolean(turn)),
  }
}

function backfill(sessionsDir, dataDir) {
  const logs = findLogs(sessionsDir)
  const archive = new Archive(join(dataDir, 'chat-memory.sqlite3'))
  const totals = {
    sessionLogs: logs.length, subagentSessions: 0, sessionsWithText: 0, emptySessions: 0,
    insertedTurns: 0, existingTurns: 0, questionOnly: 0, replyOnly: 0, openTurns: 0, failedLogs: 0,
  }
  try {
    for (const [index, log] of logs.entries()) {
      try {
        const session = readSession(log)
        if (session.subagent) {
          totals.subagentSessions += 1
          continue
        }
        totals.openTurns += session.openTurns
        if (!session.records.length) {
          totals.emptySessions += 1
          continue
        }
        const added = archive.recordBatch(session.records)
        totals.sessionsWithText += 1
        totals.insertedTurns += added
        totals.existingTurns += session.records.length - added
        totals.questionOnly += session.records.filter(record => !record.reply).length
        totals.replyOnly += session.records.filter(record => !record.question).length
      } catch (error) {
        totals.failedLogs += 1
        console.error('Could not import session log', index + 1, error.code ?? error.name)
      }
    }
  } finally {
    archive.close()
  }
  console.log(JSON.stringify(totals, null, 2))
  return totals.failedLogs > 0 ? 1 : 0
}

const [, , dataDir = process.env.RECALL_DESK_DSH_DATA_DIR, sessionsDir] = process.argv
if (!dataDir) {
  console.error('Usage: node backfill.js <data-dir> [dsh-sessions-dir]')
  process.exitCode = 1
} else {
  try {
    const source = sessionsDir ?? join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sessions')
    process.exitCode = backfill(resolve(source), resolve(dataDir))
  } catch (error) {
    console.error('Backfill failed:', error.code ?? error.name)
    process.exitCode = 1
  }
}
