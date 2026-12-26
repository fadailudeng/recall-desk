import { join, resolve } from 'node:path'
import { Archive } from './store.js'
import { Memory } from './memory.js'
import { importHistory, sessionsRoot } from './history.js'

const [, , dataDir = process.env.RECALL_DESK_DSH_DATA_DIR, sessionsDir] = process.argv
if (!dataDir) {
  console.error('Usage: node backfill.js <data-dir> [dsh-sessions-dir]')
  process.exitCode = 1
} else {
  let archive
  try {
    archive=new Archive(join(resolve(dataDir),'chat-memory.sqlite3'))
    const result=importHistory(new Memory(archive),sessionsRoot(sessionsDir),{
      logError:(n,code)=>console.error('Could not import session log',n,code),
    })
    console.log(JSON.stringify(result,null,2))
    process.exitCode=result.phase==='done'?0:1
  } catch (error) {
    console.error('Backfill failed:', error.code ?? error.name)
    process.exitCode=1
  } finally { archive?.close() }
}
