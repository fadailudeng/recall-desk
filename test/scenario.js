import {fixture,ws} from './support.js'
import {act,beginReading,createTurn} from '../agent.js'
import {readLevel,overview} from '../tiers.js'
import {manage} from '../panel.js'

// Deterministic replay of DSH calls. Never reads a profile or calls a provider.
export function scenario(t,cfg={}) {
  const f=fixture(t,{mode:'agent',...cfg})
  const {m}=f
  const prompt=(query='今天做什么？',workspace=ws)=>overview(m,{workspace,session:'fresh',query})
  const read=(level,query,workspace=ws)=>JSON.parse(readLevel(m,{level,workspace,query,session:'fresh'}).text||'{}')
  const panel=(args={})=>manage(m,null,{workspace:ws,action:'load',...args})
  const begin=(question,props={},semantic=async()=>({vectors:[]}))=>{
    const r=f.row(question,props)
    const state=createTurn(r.turn,r.time)
    const view=prompt(question,r.workspace)
    beginReading(state,view)
    const env={ws:r.workspace,workspace:r.workspace,session:{id:r.session},signal:new AbortController().signal}
    const call=async args=>JSON.parse(await act(m,args,env,state,question,semantic))
    const submit=options=>call({save:[{quote:question,kind:'event',score:85,confidence:95,...options}]})
    const finish=()=>m.record(r,[],state)
    return {r,state,view,env,call,submit,finish}
  }
  const save=async(question,item={},row={})=>{
    const h=begin(question,row)
    const result=await h.submit(item)
    h.finish()
    return result
  }
  return {...f,prompt,read,begin,save,panel}
}
