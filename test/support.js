import { Archive } from '../store.js'
import { Memory } from '../memory.js'
import { compose } from '../context.js'
import { workspaceKey } from '../messages.js'
import { resolve } from 'node:path'

export const ws=workspaceKey(resolve('fixture-one'))
export const other=workspaceKey(resolve('fixture-two'))
export const epoch=Date.UTC(2026,4,18,12)

export function fixture(t,config={},path=':memory:') {
  let now=epoch
  const a=new Archive(path)
  if (t) t.after(()=>a.close())
  // Historical 0.3 regressions exercise the opt-in local fallback.
  const m=new Memory(a,{mode:'local',...config},()=>now)
  let seq=0
  const row=(question,opts={})=>({session:'s'+(++seq),turn:1,time:now++,workspace:ws,question,reply:'好的。',interrupted:false,note:'',...opts})
  const write=(q,o={},notes)=>m.record(row(q,o),notes)
  const seed=(...data)=>{
    a.recordBatch(data.map(x=>Array.isArray(x)?row(...x):row(x)))
    m.importAll()
  }
  const ask=(query,previous={},session='fresh')=>compose(m,{query,workspace:ws,session,previous})
  const all=(status='active')=>m.sql("SELECT * FROM rd_facts WHERE status=? ORDER BY id").all(status)
  const count=table=>m.sql('SELECT count(*) n FROM '+table).get().n
  return {m,a,row,write,seed,ask,all,count,tick:duration=>{now+=duration}}
}
