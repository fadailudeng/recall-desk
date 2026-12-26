// Keep decompression, indexing and old records off the DSH UI/event loop.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { join } from 'node:path'
import { Archive } from './store.js'
import { Memory } from './memory.js'
import { importHistory, newTotals, sessionsRoot } from './history.js'

const role='recall-desk.history.v1'
const errors={
  ENOENT:'没有找到本机 DSH 会话目录。请先完成一次对话。',
  EACCES:'无法读取本机 DSH 会话目录，请检查读取权限。',
  EPERM:'没有读取会话目录的权限。',
  ARCHIVE_DISABLED:'已关闭聊天原文归档，导入停止。',
}
const failure=code=>Object.hasOwn(errors,code)?errors[code]:'导入中断。已完成的批次已保留，可重试。'

function run(data) {
  const flag=new Int32Array(data.stop)
  const cancel=()=>Atomics.load(flag,0)!==0
  let archive,previous=0,lastPhase
  try {
    archive=new Archive(join(data.dataDir,'chat-memory.sqlite3'))
    const mem=new Memory(archive,data.defaults)
    importHistory(mem,data.root,{
      workspace:data.workspace,cancel,
      report(value) {
        const now=Date.now()
        if (lastPhase===value.phase && now-previous<120) return
        previous=now
        lastPhase=value.phase
        parentPort.postMessage(value)
      },
    })
  } catch (error) {
    parentPort.postMessage({phase:'failed',message:failure(error.code)})
  } finally { archive?.close() }
}
if (!isMainThread && workerData?.role===role) run(workerData)

// Only trusted plugin configuration supplies paths. The UI can choose all
// workspaces or a filter, never a source, target path, command or SQL.
export function historyTask(mem,dataDir,configuredRoot) {
  const root=sessionsRoot(configuredRoot)
  let state={phase:'idle',running:false,...newTotals()}
  let current,disposed=false
  const status=()=>({...state})
  const cancel=()=>{
    if (current && state.running) {
      Atomics.store(current.flag,0,1)
      state.stopping=true
    }
    return status()
  }
  function start(workspace='') {
    if (disposed) throw new RangeError('插件已关闭')
    if (current) return status()
    if (!mem.reload().archiveText) throw new RangeError('请先在设置中开启归档聊天原文')
    const stop=new SharedArrayBuffer(4)
    const worker=new Worker(new URL('./importer.js',import.meta.url),{
      workerData:{role,root,dataDir,workspace,defaults:{...mem.cfg},stop},execArgv:[],
    })
    current={worker,flag:new Int32Array(stop)}
    state={phase:'scanning',workspace,started:Date.now(),running:true,stopping:false,...newTotals()}
    const fail=()=>{state={...state,phase:'failed',message:failure()}}
    worker.on('message',data=>{state={...state,...data}})
    worker.on('error',fail)
    worker.on('exit',code=>{
      if (code || ['scanning','importing'].includes(state.phase)) fail()
      state={...state,running:false,stopping:false,finished:Date.now()}
      current=null
    })
    worker.unref()
    return status()
  }
  return {start,cancel,status,close(){disposed=true;cancel()}}
}
