// DSH web/desktop module. Reuse the shell's React and authenticated Connection.
window.__ModuleLoader__.load({
  id: 'recall-desk-dsh',
  factory(require) {
    const React = require('react')
    const { createElement: h, useEffect, useState, useRef } = React
    const css = `
.rd3{--ink:inherit;--teal:light-dark(#0e7166,#69d9c5);--subtle:color-mix(in srgb,currentColor 65%,transparent);--line:color-mix(in srgb,currentColor 13%,transparent);--tint:color-mix(in srgb,currentColor 4%,transparent);--wash:color-mix(in srgb,var(--teal) 8%,transparent);--danger:light-dark(#b43930,#ff9e91);font:13px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:var(--ink);padding:2px 2px 36px;max-width:870px;min-width:0;container-type:inline-size;overflow-wrap:anywhere}
.rd3 *{box-sizing:border-box}.rd3 p,.rd3 h2,.rd3 h3,.rd3 h4{margin:0;text-wrap:pretty}.rd3 h2{font-weight:650;line-height:1.3;letter-spacing:-.5px;font-size:21px}.rd3 h3{font-weight:650;font-size:15px}.rd3 h4{font-weight:620;font-size:13px}
.rd3 .rd-card .rd-head.rd-wrap{margin:0}.rd3 .rd-feedback[role]{position:sticky;top:0;z-index:2;background:color-mix(in srgb,var(--teal) 10%,Canvas)}
.rd3 .rd-bar,.rd3 .rd-head,.rd3 .rd-meta,.rd3 .rd-line,.rd3 .rd-tabs{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.rd3 .rd-head,.rd3 .rd-line{justify-content:space-between}.rd3 .rd-head{margin:0 0 16px}.rd3 .rd-line{padding:11px 0;gap:12px;border-bottom:1px solid var(--line)}.rd3 .rd-line:last-child{border-bottom:0}
.rd3 .rd-grow{flex:1;min-width:100px}.rd3 .rd-space{flex:1;min-width:6px}.rd3 .rd-small,.rd3 small,.rd3 time{font-size:12px;color:var(--subtle)}.rd3 strong{font-weight:650}.rd3 svg{flex:none;vertical-align:middle}.rd3 .rd-brand{display:grid;place-items:center;width:36px;height:36px;border-radius:10px;color:var(--teal);background:var(--wash);margin-right:2px}
.rd3 button,.rd3 select,.rd3 input,.rd3 textarea{font:inherit;color:inherit;border:1px solid var(--line);background:transparent;border-radius:8px;line-height:1.4;padding:7px 9px;min-width:0;max-width:100%;outline:none}
.rd3 input[type=number]{width:94px;font-variant-numeric:tabular-nums}.rd3 select{white-space:nowrap;text-overflow:ellipsis;padding-right:4px}.rd3 select option{background:Canvas;color:CanvasText}.rd3 textarea{width:100%;resize:vertical;min-height:92px}.rd3 .rd-full{width:100%}.rd3 button{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;transition:background-color .12s,border-color .12s}
.rd3 button:not(:disabled):hover,.rd3 button.is-active{background:var(--wash);color:var(--teal);border-color:var(--teal)}.rd3 button:disabled{opacity:.48;cursor:default}.rd3 button:focus-visible,.rd3 select:focus-visible,.rd3 input:focus,.rd3 textarea:focus{outline:2px solid var(--teal);outline-offset:2px}.rd3 .rd-primary{background:#11766b;border-color:#11766b;color:white}.rd3 .rd-primary:not(:disabled):hover{background:#0c5e55;color:white}
.rd3 .rd-plain{border-color:transparent;padding:4px 6px}.rd3 .rd-danger{color:var(--danger)}.rd3 .rd-tabs{border-bottom:1px solid var(--line);gap:17px;margin:12px 0 16px}.rd3 .rd-tabs button{padding:9px 1px 8px;border:0;border-bottom:2px solid transparent;border-radius:0}
.rd3 .rd-tabs button[aria-pressed=true]{color:var(--teal);font-weight:650;border-bottom-color:currentColor}.rd3 .rd-tabs button:not(:disabled):hover{background:transparent}
.rd3 .rd-usage{background:var(--wash);color:inherit;border:1px solid color-mix(in srgb,var(--teal) 16%,transparent);border-radius:12px;padding:15px 16px}
.rd3 .rd-big{font-size:22px;font-weight:660;color:var(--teal);letter-spacing:-.6px}.rd3 .rd-number{font-variant-numeric:tabular-nums}.rd3 .rd-meter{height:5px;border-radius:8px;background:var(--line);overflow:hidden;margin:8px 0}.rd3 .rd-meter i{display:block;height:100%;background:var(--teal);border-radius:8px}
.rd3 .rd-card{border:1px solid var(--line);border-radius:12px;padding:13px 15px;margin-top:10px}.rd3 .rd-body{font-size:14px;white-space:pre-wrap;margin:9px 0;line-height:1.65;overflow-wrap:anywhere;user-select:text}.rd3 .rd-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.rd3 .rd-meta{gap:6px;font-size:12px;color:var(--subtle)}.rd3 .rd-tag{display:inline-block;font-size:11px;line-height:1.6;padding:1px 7px;border-radius:5px;background:var(--tint);color:inherit}
.rd3 .rd-green{color:var(--teal);background:var(--wash)}.rd3 .rd-pin{border-left:3px solid var(--teal)}.rd3 .rd-wrap{padding-top:13px}.rd3 .rd-caption{display:block;margin:9px 0 4px;color:var(--subtle);font-size:12px}.rd3 .rd-badge{font-size:11px;color:var(--subtle);letter-spacing:.2px}
.rd3 .rd-switch{width:36px;height:21px;border-radius:20px;padding:2px;background:var(--line);border:none;flex:none;justify-content:flex-start}.rd3 .rd-switch[aria-checked=true]{background:#11766b;justify-content:flex-end}.rd3 .rd-switch:not(:disabled):hover{box-shadow:0 0 0 2px var(--line)}.rd3 .rd-switch[aria-checked=false]:hover{background:var(--line)}
.rd3 .rd-switch i{width:17px;height:17px;border-radius:50%;background:white;box-shadow:0 1px 3px #0003}.rd3 .rd-empty{padding:28px 12px;text-align:center;border:1px dashed var(--line);border-radius:10px;margin-top:12px}
.rd3 .rd-feedback{background:var(--wash);border-radius:8px;padding:9px 12px;margin:10px 0}.rd3 .rd-note{padding:10px 12px;border:1px solid var(--line);background:var(--tint);border-radius:9px;margin-top:10px}.rd3 .rd-preview{white-space:pre-wrap;font:12px/1.7 ui-monospace,Consolas,monospace;overflow:auto;max-height:420px;word-break:break-word;user-select:text}
.rd3 .rd-stats{display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--subtle);margin:10px 0 0}.rd3 .rd-stats b{color:var(--teal);font-weight:600}.rd3 .rd-trail{border-left:2px solid var(--line);margin:10px 0 0 5px;padding:0 0 1px 14px}.rd3 .rd-stop{position:relative;padding:0 0 15px}.rd3 .rd-stop:last-child{padding:0}.rd3 .rd-stop:before{content:"";position:absolute;left:-19px;top:5px;border-radius:50%;background:var(--teal);width:8px;height:8px}.rd3 .rd-stop p{margin:3px 0}.rd3 .rd-stop.is-old:before{background:GrayText}
.rd3 .rd-pager{display:flex;align-items:center;justify-content:center;gap:12px;margin:12px 0}.rd3 .rd-window{max-width:min(48%,260px)}.rd3 .rd-actions{margin-top:14px;justify-content:flex-end}.rd3 .rd-pane{margin-top:16px}.rd3 .rd-icon{width:29px;height:29px;padding:4px;border:none}
@container (max-width:500px){.rd3 .rd-grid{grid-template-columns:1fr}.rd3 .rd-window{max-width:100%;width:100%}.rd3 .rd-tabs{gap:12px}.rd3 .rd-card{padding:11px}.rd3 .rd-grow{flex:1 1 142px}.rd3 .rd-usage{padding:12px}.rd3 .rd-tabs button{font-size:12px}}
`
    const layersCss=`
.rd3 .rd-tiers{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;margin:12px 0}
.rd3 .rd-tiers button{height:auto;display:grid;justify-items:start;justify-content:stretch;text-align:left;min-width:0;padding:9px 8px 8px;gap:4px;border-radius:10px;line-height:1.45;white-space:normal}
.rd3 .rd-tiers button[aria-pressed=true]{border-color:var(--teal);background:var(--wash);color:var(--teal)}
.rd3 .rd-tiers em{font:600 11px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.06em;color:var(--teal)}
.rd3 .rd-read{padding:11px 0;border-top:1px solid var(--line)}.rd3 .rd-read:last-child{padding-bottom:0}
.rd3 .rd-read p{white-space:pre-wrap;user-select:text;margin-top:5px}.rd3 .rd-read small{display:block}
.rd3 .rd-meter.is-preview{background:var(--tone, var(--line));margin:9px 0}
.rd3 .rd-dot{width:6px;height:6px;display:inline-block;border-radius:50%;background:var(--teal);margin-right:6px}
.rd3 .rd-import{margin-bottom:15px}.rd3 .rd-import button:not(:disabled){color:var(--teal);font-weight:550}
.rd3 .rd-import .rd-bar{gap:7px}.rd3 .rd-import .rd-feedback{margin-bottom:0}
.rd3 .rd-import .rd-grow small{display:block}.rd3 .rd-import progress{width:100%;height:7px;accent-color:var(--teal)}
.rd3 .rd-receipt{border-top:1px solid var(--line);padding-top:9px;margin-top:10px;font-size:12px;font-variant-numeric:tabular-nums}
.rd3 .rd-receipt b{color:var(--teal);font-weight:630}.rd3 .rd-receipt .rd-plain{color:var(--teal);font-size:12px}
.rd3 .rd-review{background:Canvas;color:CanvasText;border:1px solid var(--line);border-radius:9px;margin-top:10px;padding:10px 12px;max-height:405px;overflow-y:auto}
.rd3 .rd-review .rd-line{padding:9px 0;gap:6px}.rd3 .rd-review p{white-space:pre-wrap;user-select:text;font-size:13px}
@container(max-width:490px){.rd3 .rd-tiers button{padding:8px 4px;justify-items:center;font-size:12px}.rd3 .rd-tiers{gap:3px}.rd3 .rd-tiers small{font-size:10px}}
`
    const vectors = {
      logo:'M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4',
      inbox:'M12 3v11m-4-4 4 4 4-4M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
      plus:'M12 5v14 M5 12h14',refresh:'M20 8A9 9 0 1 0 21 15 M20 3v5h-5',
      pin:'M9 4h9l-2 6 3 4H6l3-4V4 M12 14v7',edit:'M4 20l5-1L20 8l-4-4L5 15z M13 7l4 4',
      close:'M6 6l12 12 M18 6L6 18',back:'M20 12H4 M11 5l-7 7 7 7',
    }
    const icon = (name,size=15) => h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:vectors[name]}))
    const button=(label,onClick,cls='',glyph,props={})=>h('button',{type:'button',className:cls,onClick,...props},glyph&&icon(glyph),label)
    const div=(className,...xs)=>h('div',{className},...xs)
    const small=s=>h('small',null,s)
    const field=(label,item)=>h('label',null,h('span',{className:'rd-caption'},label),item)
    const input=(label,value,onChange,opts={})=>h('input',{'aria-label':label,value:value??'',onChange:e=>onChange(e.target.value),className:'rd-full',...opts})
    const select=(label,value,options,onChange,cls='')=>h('select',{'aria-label':label,value:value??'',onChange:e=>onChange(e.target.value),className:cls},
      Object.entries(options).map(([v,t])=>h('option',{key:v,value:v},t)))
    const toggle=(label,value,fn)=>h('button',{type:'button',role:'switch','aria-label':label,'aria-checked':!!value,className:'rd-switch',onClick:()=>fn(!value)},h('i'))
    const stamp=t=>new Date(t).toLocaleString('zh-CN',{year:new Date(t).getFullYear()===new Date().getFullYear()?undefined:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
    const num=value=>Number(value??0).toLocaleString('en-US')
    const words=text=>String(text||'').split(/[,，、]/).map(x=>x.trim()).filter(Boolean)
    const help={
      automaticMemory:'关闭后不再从新回合提炼记忆，已有记忆仍可使用。',
      archiveText:'关闭后不再归档新回合，也不会从这些回合自动提炼记忆。DSH 自己的日志另行保存。',
      mode:'模型模式由当前助手判断记什么、查哪级。兼容模式保留原先的本地规则。',
      level1:'每轮自动携带简短认知和下层线索。以下额度为同一轮累计上限，不逐级相加。',
      budget:'限制记忆正文。设为 0 时停用五级读取。系统指令和工具定义由宿主另计。',
      toolAccess:'模型模式仅提供一个统一工具。关闭后仍可带入一级概要，但模型不能读写记忆。',
      confidenceFloor:'可信度不足的内容进入观察区。重要度和可信度分别计算。',
      recentClues:'观察期内，技能和亲历各保留一条短期线索。仅限达到可信门槛的自述，不会因此转为长期记忆。',
      usesToRise:'只统计有用的调用反馈和再次确认。预览和自动注入不算使用。',
      globalProfile:'按需使用其他工作区的高置信度自述、技能和偏好。项目、推断和原始回合不会随个人概要共享。',
      crossWorkspace:'工具仅在你明确要求时查询其他工作区。与个人概要共享分开控制。',
      readingBudget:'模型主动调用深度回查工具时，每次可读的原文预算。',
      semantic:'可为写入查重和深度回查补充语义候选。使用本机 Ollama，服务不可用时仍可查本地文本。',
      reinforce:'独立会话再次确认可延长半衰期。关闭后不再按次数自动升级。',
      background:'下面三个条件满足任一项即可触发。关闭后可手动整理。',
      reviewMode:'只复查缺少有效判断的回合。自动模式需开启后台整理。失败会留在列表里，等待手动重试。',
      reviewBatch:'同一工作区攒够这些新回合再自动处理。手动可提前复查，每批还受输入长度限制。',
      organizer:'默认无需额外模型。开启后仅辅助判断新发言，不会把旧库批量发给模型。',
    }

    function HistoryImport({data,call,load}) {
      const [scope,setScope]=useState('all')
      const [job,setJob]=useState(data.historyImport)
      const [busy,setBusy]=useState(false)
      const [closed,hide]=useState(false)
      const latest=useRef({})
      latest.current={call,load,data}
      useEffect(()=>{
        if (!job?.running || busy) return
        let disposed=false,timer
        const poll=async()=>{
          const next=await latest.current.call({action:'importStatus'})
          if (disposed) return
          if (!next) {timer=setTimeout(poll,1600);return}
          setJob(next)
          if (!next.running) {
            const {load,data}=latest.current
            await load(!next.workspace && !data.counts.total && !data.counts.archived && next.insertedTurns?
              {workspace:undefined,page:0}:{})
          } else timer=setTimeout(poll,400)
        }
        timer=setTimeout(poll,250)
        return ()=>{disposed=true;clearTimeout(timer)}
      },[job?.running,job?.started,busy])
      useEffect(()=>{
        if (data.historyImport?.running || data.historyImport?.started>(job?.started??0)) {
          setJob(data.historyImport)
          hide(false)
        }
      },[data.historyImport])
      const run=async()=>{
        if (busy) return
        setBusy(true)
        const result=await call({action:job?.running?'importStop':'importStart',scope})
        if (result) {setJob(result);hide(false)}
        setBusy(false)
      }
      if (!job) return null
      const {running,stopping,phase}=job
      const labels={scanning:'正在扫描本机 DSH 会话',importing:'正在导入旧会话',partial:'部分会话导入失败',
        cancelled:'已停止，已导入的内容保留',done:job.sessionLogs?'导入完成':'未找到旧会话',failed:'导入中断'}
      return div('rd-import',div('rd-bar',
        div('rd-grow',h('h4',null,'本机会话'),small(data.settings.archiveText?'按原工作区归档，自动跳过重复回合。':'请先开启聊天原文归档。')),
        running?small(job.workspace?'指定工作区':'全部工作区'):
          select('导入范围',scope,{all:'全部工作区',workspace:'当前工作区'},setScope),
        button(running?(stopping?'正在停止':'停止导入'):'一键导入旧会话',run,'',running?null:'inbox',
          {disabled:busy || !!stopping || (!running && !data.settings.archiveText)})),
        !closed && phase!=='idle'&&h('div',{className:'rd-feedback','aria-live':'polite'},
          div('rd-bar',h('strong',null,labels[phase]),div('rd-space'),
            small('已扫描 '+num(job.scanned)+' / '+num(job.sessionLogs)+' 个会话'),
            !running&&button('',()=>hide(true),'rd-icon','close',{'aria-label':'收起导入结果'})),
          running&&h('progress',{'aria-label':'导入进度',max:job.sessionLogs||1,value:phase==='scanning'?undefined:job.scanned}),
          h('p',null,'新增 '+num(job.insertedTurns-job.blockedTurns)+' 轮 · 已有 '+num(job.existingTurns)+' 轮 · 隐私跳过 '+num(job.skippedPrivate+job.blockedTurns)+' 轮'),
          small(['覆盖 '+num(job.workspaces)+' 个工作区',job.otherWorkspaces?'其他工作区跳过 '+num(job.otherWorkspaces)+' 个会话':'',
            job.openTurns?'未完成 '+num(job.openTurns)+' 轮':'',job.subagentSessions?'子助手 '+num(job.subagentSessions)+' 个':'',
            job.failedLogs?'失败 '+num(job.failedLogs)+' 个会话':'',job.failedFolders?'未读取 '+num(job.failedFolders)+' 个目录':''].filter(Boolean).join(' · ')),
          job.message&&h('p',{className:'rd-danger'},job.message),
          phase==='partial'&&h('p',null,'已保留成功的批次。可再次导入以补齐。')))
    }

    function Decisions({data,call,load,tell}) {
      const [open,setOpen]=useState('')
      const [list,setList]=useState([])
      const [busy,setBusy]=useState(false)
      const [provider,choose]=useState(data.settings.reviewMode==='ollama'?'ollama':'deepseek')
      const {last,pending,entries}=data.decisions
      const names=data.actionNames
      const labels={queued:'待整理',rejected:'未通过校验',review:'待复查',excluded:'已跳过复查'}
      const format=codes=>codes.map(n=>n+' '+names[n]).join('、')
      const result=x=>[format(x.codes),labels[x.status],x.reason==='event'?'事件待确认 · 仅留原话':''].filter(Boolean).join(' · ')
      const source=x=>x.status==='uncertain'?'尚未计次':x.via==='read'?'只读提问':x.via==='hash'?'原句匹配':x.via==='batch'?'批量复查':x.via==='manual'?'手动处理':
        x.via==='rescue'?'原文补记':x.reported.length?'模型返回 '+format(x.reported):
        x.via==='save'?'保存工具':'未收到有效判断'
      const fetchRows=async()=>{
        const page=await call({action:'reviewList'})
        if (page) setList(page.items)
      }
      useEffect(()=>{
        if (open!=='review') return
        if (!pending) {setOpen('');return}
        void fetchRows()
      },[open,pending])
      useEffect(()=>{
        if (!data.reviewStatus?.running) return
        const timer=setTimeout(()=>void load(),1000)
        return ()=>clearTimeout(timer)
      },[data])
      const handle=async args=>{
        if (busy) return
        setBusy(true)
        const response=await call(args)
        if (response && args.action==='reviewBatch')
          tell(response.failed?'复查未完成，可手动重试。':'本批处理 '+response.handled+' / '+response.count+' 轮，其余仍待核对。',response.failed)
        await load()
        await fetchRows()
        setBusy(false)
      }
      if (!last && !pending) return null
      const ids=list.filter(x=>!x.busy).map(x=>x.id)
      return div('rd-receipt',div('rd-bar',
        last&&div('rd-grow','最近判断　',h('b',null,result(last))),
        pending>0 && button('待复查 '+num(pending)+' 轮',()=>setOpen(open==='review'?'':'review'),'rd-plain'),
        button(open==='list'?'收起记录':'判断记录',()=>setOpen(open==='list'?'':'list'),'rd-plain')),
        open==='list'&&div('rd-review',h('h4',null,'最近的判断'),
          small('按实际处理结果显示。模型返回的编号可能和最后的处理不同。'),
          ...entries.map(x=>h('div',{key:x.turn_id,className:'rd-line'},
            small('T'+x.turn_id+'　'+stamp(x.time)),div('rd-grow',source(x)),h('b',null,result(x))))),
        open==='review'&&div('rd-review',div('rd-bar',h('h4',null,'复查未返回判断的原话'),div('rd-space'),
          button('收起',()=>setOpen(''),'rd-plain')),
          small('可直接在本机选择不记或保留整句。只列出本批可处理的回合。'),
          ...list.map(x=>h('div',{key:x.id,className:'rd-line'},div('rd-grow',
            small('T'+x.id+'　'+stamp(x.time)+(x.busy?' · 复查中':x.retry?' · 可重试':'')),h('p',null,x.question)),
            div('rd-bar',...[0,1].map(n=>button(n?'保留原句':'不记',()=>handle({action:'reviewOne',id:x.id,decision:n}),'',null,
              {disabled:busy||x.busy,'aria-label':(n?'保留原句':'不记')+' T'+x.id}))))),
          div('rd-bar rd-wrap',select('本次复查模型',provider,{deepseek:'DeepSeek Flash',ollama:'本机 Ollama'},choose),
            button(busy?'处理中…':'复查本批 '+ids.length+' 轮',()=>handle({action:'reviewBatch',ids,provider,confirmCloud:provider==='deepseek'}),'rd-primary',null,
              {disabled:busy||!ids.length})),
          small(provider==='deepseek'?'点击复查会将本批原话和相关记忆候选发给 DeepSeek Flash，消耗额外额度。':'使用设置中指定的本机 Ollama 模型。')))
    }

    function Editor({item,data,save,cancel}) {
      const [form,set]=useState({text:item?.body||'',kind:item?.kind||'core',state:item?.state||'fact',score:item?.score??90,
        until:item?.untilLocal||'',phase:item?.phase||'',
        project:item?.project||'',tags:item?.tags.join('，')||'',scenes:item?.scenes.join('，')||'',
        pinned:!!item?.pinned,permanent:!!item?.permanent,shared:item?.shared??0,level:item?.depth||0})
      const change=k=>v=>set(prev=>({...prev,[k]:v}))
      return div('rd-card',
        h('h3',null,item?'编辑记忆':'新增记忆'),
        field('内容',h('textarea',{'aria-label':'内容',value:form.text,autoFocus:true,maxLength:1200,rows:4,onChange:e=>change('text')(e.target.value),placeholder:'保留具体事实、原因或使用偏好'})),
        div('rd-grid',field('分类',select('分类',form.kind,data.groups,change('kind'),'rd-full')),
          field('性质',select('性质',form.state,data.states,change('state'),'rd-full'))),
        div('rd-grid',field('所属项目',input('所属项目',form.project,change('project'),{maxLength:60,placeholder:'可留空'})),
          field('重要程度',input('重要程度',form.score,change('score'),{type:'number',min:0,max:100}))),
        div('rd-grid',field('问题进度',select('问题进度',form.phase,{'':'普通记忆',...data.phases},change('phase'),'rd-full')),
          field('有效截止时间',input('有效截止时间',form.until,change('until'),{type:'datetime-local'}))),
        small('按本机时间，留空表示不限期。过期或已解决后只供回查，置顶也不再自动带入。'),
        field('关联标签',input('关联标签',form.tags,change('tags'),{placeholder:'用逗号分隔，如动画、渲染'})),
        field('适用场景',input('适用场景',form.scenes,change('scenes'),{placeholder:'项目建议、教学、接续、规划、个人介绍'})),
        field('共享范围',select('共享范围',form.shared,{0:'随个人概要设置',1:'跨工作区共享此条概要','-1':'仅此工作区'},v=>change('shared')(Number(v)),'rd-full')),
        data.settings.mode==='agent'&&field('基础层级',select('基础层级',form.level,{0:'跟随分类',1:'一级 · 基础认知',2:'二级 · 经历与习惯',3:'三级 · 项目和困难',4:'四级 · 经过与决策',...(item?.origins?.length?{5:'五级 · 仅回查原文'}:{})},v=>change('level')(Number(v)),'rd-full')),
        ...[['pinned','优先带入'],['permanent','永不衰减']].map(([key,text])=>
          div('rd-line',text,toggle(text,form[key],change(key)))),
        div('rd-bar rd-actions',button('取消',cancel),button('保存记忆',()=>save({...form,until:item?.untilLocal===form.until?undefined:form.until,level:item && item.depth===form.level?undefined:form.level,score:Number(form.score),tags:form.tags?words(form.tags):undefined,
          scenes:form.scenes?words(form.scenes):undefined,keep:true}),'rd-primary',null,{disabled:!form.text.trim()})))
    }

    function Settings({data,save,run}) {
      const [draft,set]=useState({...data.settings})
      const [confirm,setConfirm]=useState(false)
      const change=k=>v=>{set(a=>({...a,[k]:v}));setConfirm(false)}
      function row([key,opt]) {
        if (key==='ollamaModel' && draft.mode==='local' && draft.organizer!=='ollama') return null
        if (draft.mode==='agent' && ['readingBudget','organizer'].includes(key)) return null
        if (draft.mode==='local' && ['level1','level2','level3','level4','confidenceFloor','usesToRise','recentClues','reviewMode','reviewBatch'].includes(key)) return null
        const value=draft[key]
        const choices=key==='toolAccess' && draft.mode==='agent'?{auto:'统一工具',off:'关闭'}:opt.choices
        const control=typeof opt.value==='boolean'?toggle(opt.label,value,change(key)):
          choices?select(opt.label,choices[value]?value:'auto',choices,change(key)):
          typeof opt.value==='number'?div('rd-bar',input(opt.label,value,change(key),{type:'number',min:opt.min,max:opt.max,step:1}),small(opt.unit)):
          input(opt.label,value,change(key),{style:{width:180}})
        return h('div',{key,className:'rd-line'},div('rd-grow',h('h4',null,opt.label),help[key]&&small(help[key])),control)
      }
      const cloud=draft.organizer==='deepseek' && data.settings.organizer!=='deepseek'
      const reviewCloud=draft.reviewMode==='deepseek' && data.settings.reviewMode!=='deepseek'
      const global=draft.globalProfile && !data.settings.globalProfile
      const commit=()=>{
        if ((cloud || global || reviewCloud) && !confirm) return setConfirm(true)
        const result={...draft}
        for (const [key,opt] of Object.entries(data.schema)) if (typeof opt.value==='number') result[key]=draft[key]===''?null:Number(draft[key])
        save(result,confirm)
      }
      return div('rd-pane',div('rd-head',h('h3',null,'记忆设置'),button('整理待处理项',run,'','refresh')),
        small('以下设置适用于本机所有工作区。修改后请保存。'),
        ...['五级记忆','回忆','写入','整理','遗忘'].map(name=>div('rd-card',h('h3',null,name),...Object.entries(data.schema).filter(([,o])=>o.section===name).map(row))),
        cloud&&div('rd-feedback rd-danger','开启后，会将符合条件的新用户原句交给 DeepSeek Flash 分类，产生额外云端请求和额度消耗。'),
        reviewCloud&&div('rd-feedback rd-danger','开启后会将各工作区中漏判断的原话及其相关记忆候选分批发给 DeepSeek Flash，产生额外额度消耗。旧会话导入不触发复查。'),
        global&&div('rd-feedback rd-danger','同一数据库里的工作区可以使用彼此的个人概要，含已有记录。选中的内容会发给当前聊天模型。可将单条记忆设为“仅此工作区”。'),
        div('rd-bar rd-actions',button('恢复默认值',()=>{set({...data.defaults});setConfirm(false)},'rd-plain'),button('放弃修改',()=>{set({...data.settings});setConfirm(false)}),
          button(confirm?'确认开启并保存':'保存设置',commit,'rd-primary')))
    }

    function Projects({items,save,filter}) {
      const [draft,set]=useState(null)
      const edit=(p={})=>set({name:p.name||'',goal:p.goal||'',location:p.location||'',aliases:(p.aliases||[]).join('，'),fixed:!!p.name})
      const bind=k=>v=>set(a=>({...a,[k]:v}))
      return div('',div('rd-head',h('h3',null,'工作区项目'),button('添加项目',()=>edit(),'','plus')),
        draft && div('rd-card',
          field('项目名称',input('项目名称',draft.name,bind('name'),{readOnly:draft.fixed,maxLength:60})),
          field('别名',input('别名',draft.aliases,bind('aliases'),{placeholder:'用逗号分隔'})),
          field('目标',input('目标',draft.goal,bind('goal'),{maxLength:600})),
          field('工程目录',input('工程目录',draft.location,bind('location'),{maxLength:500})),
          div('rd-actions rd-bar',button('取消',()=>set(null)),button('保存项目',async()=>{
            if (await save({...draft,aliases:words(draft.aliases)})) set(null)
          },'rd-primary',null,{disabled:!draft.name.trim()}))),
        ...items.map(p=>h('article',{className:'rd-card',key:p.name},
          div('rd-head',h('h3',null,p.name),small(stamp(p.updated))),p.goal&&h('p',null,p.goal),
          p.aliases.length>0&&small('别名　'+p.aliases.join('、')),p.location&&div('rd-small',p.location),
          div('rd-wrap',small('关联 '+num(p.sessions)+' 个会话')),
          ...p.latest.slice(0,2).map(f=>div('rd-note',small('M'+f.id+' · '+({decision:'已确认',plan:'计划',verified:'已核实',correction:'更正',reported:'执行报告'}[f.state]||'记录')),h('p',null,f.body))),
          div('rd-actions rd-bar',button('编辑项目',()=>edit(p),'rd-plain','edit'),button('查看记忆',()=>filter(p.name))))),
        !items.length&&!draft&&div('rd-empty','还没有项目。可以添加项目与别名，也可以在聊天中提到项目名称。'))
    }

    function eventLabel(e) {
      if (e.eventType===0) return '旧事重述'
      if (e.eventType===2) return '事件进展'
      if (e.eventCount>0) return '新发生 '+e.eventCount+' 次'
      return e.occurrence || e.newEvent ? '独立发生' : '提及'
    }

    function ReadItems({text,open}) {
      let items
      try {items=JSON.parse(text).items} catch { /* First level is plain text */ }
      if (!items?.length) return div('rd-preview',items?'没找到符合条件的资料，请换个主题或查看更深一层。':text||'尚无可带入的资料。')
      return div('rd-preview',...items.map(item=>div('rd-read',
        div('rd-bar',h('b',null,item.id||item.name),item.next&&small('详见 L'+item.next),
          small([item.type,item.status,item.when,item.until,item.project,item.topic,item.confidence?'置信度 '+item.confidence:''].filter(Boolean).join(' · '))),
        item.context&&small(item.context),
        (item.mentions>1||item.occurrences>1)&&small('提及 '+item.mentions+' 次'+(item.occurrences?' · 独立发生 '+item.occurrences+' 次':'')),
        h('p',null,item.text||item.hint||item.goal||item.user||''),
        item.assistant&&h('p',null,'助手　'+item.assistant),item.note&&h('p',null,'笔记　'+item.note),
        item.history&&div('rd-trail',...item.history.map(x=>div('rd-stop'+(x.status==='当前'?'':' is-old'),
          small(x.when+' · '+x.status+' · '+x.id),h('p',null,x.text),x.reasons&&small(x.reasons.join(' '))))),
        item.reasons&&small(item.reasons.join(' ')),
        item.evidence&&div('rd-trail',...item.evidence.map(e=>div('rd-stop',
          small(e.when+' · '+e.id+' · '+eventLabel(e)),h('p',null,e.quote)))),
        item.sources?.length>0&&small('来源　'+item.sources.join('、')),
        item.turn&&small(item.session+'　回合 '+item.turn),
        item.id?.startsWith('T')&&item.truncated&&button('打开本轮原文',()=>open(item.id,0),'rd-plain'),
        item.nextOffset&&button('读下一段',()=>open(item.id,item.nextOffset),'rd-plain'))))
    }

    function Preview({data,call}) {
      const [query,set]=useState('')
      const [answer,show]=useState(null)
      const [level,choose]=useState(1)
      const request=useRef(0)
      async function read(n,next=false,subject=query,offset=0) {
        choose(n)
        const seq=++request.current
        const value=await call({action:'preview',level:n,query:subject,offset,previous:next?answer?.previous:undefined})
        if (seq===request.current) show(value)
      }
      if (data.settings.mode==='agent') return div('rd-pane',h('h3',null,'模拟一次记忆读取'),
        small('一级随对话提供。选择其他层级，预览模型主动回查时能得到的资料。不调用模型，不增加记忆强度。'),
        field('查询内容',input('模拟提问',query,set,{placeholder:'输入主题、记忆 M 编号或原文 T 编号',onKeyDown:e=>{if(e.key==='Enter')read(level)}})),
        div('rd-tiers',...['认知','经历','项目','经过','原文'].map((s,i)=>
          button(h(React.Fragment,null,h('em',null,'L'+(i+1)),h('strong',null,s),
            small(num(Math.min(data.settings.budget,data.settings['level'+(i+1)]??data.settings.budget)))),
            ()=>read(i+1),'',null,{'aria-pressed':level===i+1,'aria-label':'预览'+(i+1)+'级'}))),
        div('rd-head',small(data.levels[level]+' · 单位为估算 token'),div('rd-bar',
          answer&&level>1&&button('接着追问',()=>read(level,true)),button('预览记忆',()=>read(level),'rd-primary'))),
        answer&&div('rd-card',div('rd-head',h('h3',null,'L'+answer.level+' · '+data.levels[answer.level]),
          small(num(answer.cost)+' / '+num(answer.cap)+' token')),
          div('rd-meter is-preview',h('i',{style:{width:(answer.cap?answer.cost*100/answer.cap:0)+'%'}})),
          small('一级 '+num(answer.base)+'　额外回查 '+num(answer.cost-answer.base)+'　补搜 '+answer.rounds+' 轮'),
          h(ReadItems,{text:answer.text,open:(id,offset)=>{set(id);read(5,false,id,offset)}})))
      return div('',h('h3',null,'本地预览'),small('查看新对话会带入哪些记忆。不调用模型，也不强化记忆。'),
        field('模拟提问',h('textarea',{'aria-label':'模拟提问',value:query,rows:3,placeholder:'例如，周末做个什么项目好？',onChange:e=>set(e.target.value)})),
        div('rd-actions rd-bar',answer&&button('接着追问',async()=>show(await call({action:'preview',query,previous:answer.previous}))),
          button('预览记忆',async()=>show(await call({action:'preview',query})),'rd-primary')),
        answer&&div('rd-card',div('rd-head',h('h3',null,'预计 '+num(answer.cost)+' token'),small('自动补搜 '+answer.rounds+' 轮')),
          div('rd-preview',answer.text||'当前没有需要带入的记忆。')))
    }

    function entryActions(item,edit,open,remove,update,history,resume) {
      const paused=item.status==='paused'
      const inert=item.status==='retired'||paused
      return div('rd-bar',
        !paused && item.origins.length>0 && button('出处',open,'rd-plain'),
        item.hasTimeline && button('变化过程',history,'rd-plain'),
        !inert && button('编辑',edit,'rd-plain'),
        item.status==='watch' && button('保留',()=>update({keep:true}),'rd-plain'),
        item.sleeping && button('唤醒',()=>update({wake:true}),'rd-plain'),
        paused ? button('恢复使用',resume,'rd-plain'):button('暂停使用',()=>remove(false),'rd-plain'),
        button('彻底删除',()=>remove(true),'rd-plain rd-danger'))
    }

    function Library({data,state,load,call,mutate}) {
      const [edit,setEdit]=useState(null)
      const [search,searchFor]=useState(state.search||'')
      const [source,setSource]=useState(null)
      const [removal,remove]=useState(null)
      const [history,setHistory]=useState(null)
      const timeline=async id=>{
        if (history?.id===id) return setHistory(null)
        const steps=await call({action:'history',id})
        if (steps) setHistory({id,steps})
      }
      const removing=async(id,purge)=>{
        const plan=await call({action:'impact',id})
        if (plan) remove({...plan,id,purge})
      }
      const confirmRemoval=async()=>{
        if (!removal) return
        const {id,purge,version}=removal
        const success=await mutate({action:purge?'purge':'forget',id,version,confirm:true},
          purge?'已从插件中彻底删除':'已暂停使用，可在记忆库恢复')
        if (success) {remove(null);setSource(null);setHistory(null)}
      }
      const update=patch=>{load({page:0,...patch});setEdit(null);setSource(null);setHistory(null);remove(null)}
      const open=async(item,src)=>{
        const id=src?.id??item.origins[0].id
        if (source?.id===id && source?.fact===item.id) return setSource(null)
        const info=await call({action:'source',id:item.id,turnId:id})
        setSource(info?{...info,fact:item.id}:null)
      }
      const save=async value=>{
        if (await mutate({action:edit.id?'edit':'create',id:edit.id,value},'已保存记忆')) setEdit(null)
      }
      function card(item) {
        if (edit?.id===item.id) return h(Editor,{key:item.id,item,data,save,cancel:()=>setEdit(null)})
        const inspect=item.speaker==='quarantine'
        const pin=()=>mutate({action:'edit',id:item.id,value:{pinned:!item.pinned}},item.pinned?'已取消置顶':'已置顶')
        return h('article',{key:item.id,className:'rd-card'+(item.pinned?' rd-pin':'')},
          div('rd-meta',h('span',{className:'rd-tag rd-green'},data.groups[item.kind]),
            h('span',{className:'rd-tag'},data.states[item.state]),
            data.settings.mode==='agent'&&item.status==='active'&&h('span',{className:'rd-tag'},'L'+item.level+' · '+data.levels[item.level]),
            item.status==='paused'&&h('span',{className:'rd-tag'},'已暂停'),
            item.status==='retired'&&h('span',{className:'rd-tag'},'已失效'),
            !!item.phase&&h('span',{className:'rd-tag'+(item.phase==='resolved'?' rd-green':'')},data.phases[item.phase]),
            item.expired&&h('span',{className:'rd-tag'},'已过期'),
            !!item.untilLabel&&h('span',{className:'rd-tag'},item.untilLabel),
            item.status==='watch'&&!item.expired&&item.phase!=='resolved'&&h('span',{className:'rd-tag'},'观察至 '+stamp(item.expires)),
            !!item.permanent&&h('span',{className:'rd-tag'},'永久'),
            item.sleeping&&h('span',{className:'rd-tag'},'沉睡'),
            item.shared===1&&h('span',{className:'rd-tag'},'已共享'),
            item.shared===-1&&h('span',{className:'rd-tag'},'仅本地工作区'),
            item.sharedByProfile&&h('span',{className:'rd-tag'},'个人概要共享'),
            item.project&&h('strong',null,item.project),
            div('rd-space'),small('M'+item.id),
            item.status!=='paused'&&item.status!=='retired'&&button('',pin,'rd-icon'+(item.pinned?' is-active':''),'pin',
              {'aria-label':item.pinned?'取消置顶':'置顶',title:item.pinned?'取消置顶':'置顶','aria-pressed':!!item.pinned})),
          div('rd-body',item.body),
          inspect&&div('rd-note',small('本轮与删除过的内容相似，已隔离。确认无关后再恢复原文。'),
            button('仅在本地核对',async()=>{
              const check=await call({action:'inspect',id:item.id})
              if (check) setSource({...check,fact:item.id,session:'隔离记录'})
            },'rd-plain')),
          !!item.cue&&div('rd-small','摘要　'+item.cue),
          item.guarded===1&&div('rd-small','摘要可能漏掉限制条件，已保留原话。'),
          item.guarded===2&&div('rd-note','旧版摘录可能不完整。已停止自动带入，请核对出处后编辑正文。'),
          (item.expired||item.phase==='resolved')&&div('rd-small','仅供历史回查'),
          item.replaced_by&&div('rd-small','后续变更　M'+item.replaced_by),
          (item.tags.length>0||item.scenes.length>0)&&div('rd-small',[...item.tags,...item.scenes].join(' · ')),
          div('rd-stats',h('span',null,'重要度 ',h('b',null,item.score)),
            h('span',{title:'根据来源和独立会话数量估计，并非统计概率'},'置信度 ',h('b',null,item.confidence)),
            h('span',null,'活跃度 ',h('b',null,item.activity)),item.observations>1&&small(item.observations+' 个会话支持'),
            (item.mentions>1||item.occurrences>1)&&small('提及 '+item.mentions+' 次'),
            item.occurrences>0&&small('独立发生 '+item.occurrences+' 次'),
            item.uses>0&&small('有效使用 '+item.uses+' 次')),
          div('rd-head rd-wrap',small('上次激活 '+stamp(item.activated)),
            entryActions(item,()=>setEdit(item),()=>open(item),purge=>removing(item.id,purge),
              value=>mutate({action:'edit',id:item.id,value},'已更新记忆'),()=>timeline(item.id),()=>{
                if (inspect && source?.fact!==item.id) return call({action:'inspect',id:item.id}).then(check=>{
                  if(check)setSource({...check,fact:item.id,session:'请核对原文后确认解封'})
                })
                return mutate({action:'resume',id:item.id,confirm:inspect},'已恢复使用')
              })),
          history?.id===item.id && div('rd-note',h('h4',null,'变化过程'),div('rd-trail',
            ...history.steps.map(x=>div('rd-stop'+(x.status==='active'?'':' is-old'),
              small(stamp(x.updated)+'　M'+x.id+' · '+x.stage+' · '+data.states[x.state]),h('p',null,x.body),
              ...x.evidence.map(e=>div('rd-small',stamp(e.time)+' · '+e.source+' · '+eventLabel(e)+'　'+e.quote)),
              ...x.reasons.map(note=>div('rd-small',note)))))),

          source?.fact===item.id&&div('rd-note',
            div('rd-bar',...item.origins.map(src=>button('第 '+src.turn+' 回合',()=>open(item,src),src.id===source.id?'is-active':'',null,{title:src.session}))),
            div('rd-caption',source.session+' · '+stamp(source.time)),
            ...[['question','用户原话'],['reply','助手回复'],['note','随附笔记']].filter(([k])=>source[k])
              .map(([k,label])=>div('',h('h4',null,label),div('rd-preview',source[k])))),
          removal?.id===item.id&&div('rd-note',
            h('h4',null,removal.purge?'确认从 Recall Desk 彻底删除？':'确认暂停使用？'),
            h('p',null,'涉及 '+num(removal.facts)+' 条关联记忆、'+num(removal.turns)+' 个完整回合'+(removal.projects?'和 '+num(removal.projects)+' 个项目':'')+'。'),
            small(removal.purge?'会清空相关回合的用户原话、助手回复、笔记和索引，无法撤销。保留防止重复导入的标记。DSH 自己的聊天日志和外部备份不受影响。':
              '相关记忆和来源回合将停止参与自动回忆、搜索和整理。本地内容保留，可随时恢复。'),
            div('rd-actions rd-bar',button('取消',()=>remove(null)),
              button(removal.purge?'确认彻底删除':'确认暂停',confirmRemoval,removal.purge?'rd-danger':'rd-primary'))))
      }

      return div('',
        h('form',{className:'rd-bar',onSubmit:e=>{e.preventDefault();update({search})}},
          input('搜索记忆',search,searchFor,{type:'search',placeholder:'搜索内容、标签或项目',className:'rd-grow'}),
          button('搜索',null,'',null,{type:'submit'}),
          button('新增',()=>setEdit({}),'rd-primary','plus')),
        div('rd-bar rd-wrap',
          select('筛选分类',state.kind,{'':'全部分类',...data.groups},kind=>update({kind})),
          select('筛选状态',state.status,{'':'所有状态',active:'有效',watch:'观察中',expired:'已过期',...data.phases,review:'待核对原文',paused:'已暂停',retired:'已失效'},status=>update({status})),
          data.projects.length>0&&select('筛选项目',state.project,{'':'全部项目',...Object.fromEntries(data.projects.map(p=>[p.name,p.name]))},project=>update({project}),'rd-window'),
          button('置顶',()=>update({pinned:!state.pinned}),state.pinned?'is-active':'','pin',{'aria-pressed':!!state.pinned}),
          div('rd-space'),small(num(data.total)+' 条')),
        edit&&!edit.id&&h(Editor,{data,save,cancel:()=>setEdit(null)}),
        ...data.facts.map(card),
        !data.facts.length&&!edit&&div('rd-empty',h('h3',null,data.counts.total?'没有匹配的记忆':'还没有记忆'),
          small(data.counts.total?'换个关键词，或清除筛选条件。':'可以手动新增，或在对话里说“请记住……”'),
          data.counts.total>0&&div('rd-wrap',button('清除筛选',()=>{searchFor('');update({kind:'',status:'',project:'',pinned:false,search:''})}))),
        (data.total>24||state.page>0)&&div('rd-pager',button('上一页',()=>update({page:data.page-1}),'',null,{disabled:data.page<=0}),
          small((data.page+1)+' / '+Math.max(1,Math.ceil(data.total/24))),
          button('下一页',()=>update({page:data.page+1}),'',null,{disabled:(data.page+1)*24>=data.total})))
    }

    function apply(ctx) {
      async function rpc(payload) {
        const out=await ctx.connection.rpc.call('/api','recall-desk',payload)
        if (!out.ok) throw new Error(out.error.message)
        return out.value
      }
      function Page() {
        const [page,tab]=useState('记忆库')
        const [data,setData]=useState(null)
        const [notice,show]=useState(null)
        const [state,change]=useState({page:0})
        const req=useRef(0)
        const note=useRef(null)
        function tell(text,error=false) {
          clearTimeout(note.current)
          show({text,error})
          if (!error) note.current=setTimeout(()=>show(null),3500)
        }
        async function call(payload) {
          try {return await rpc({workspace:data?.workspace,...payload})}
          catch (err) {tell(err.message,true);return null}
        }
        async function load(delta={}) {
          const token=++req.current
          const next={...state,...delta}
          const snapshot=await call({...next,action:'load'})
          if (token!==req.current || !snapshot) return
          change({...next,workspace:snapshot.workspace})
          setData(snapshot)
        }
        async function mutate(args,text) {
          const result=await call(args)
          if (result==null) return false
          tell(text)
          await load()
          return true
        }
        useEffect(()=>{load();return()=>{req.current++;clearTimeout(note.current)}},[])
        if (!data) return div('rd3',h('style',null,css+layersCss),notice?.text||'正在读取本地记忆…',notice&&button('重试',()=>load()))
        const u=data.usage,c=data.counts
        const cap=data.settings.budget
        function switchSpace(workspace) {
          load({workspace,kind:'',status:'',page:0,project:'',search:'',pinned:false})
        }
        return div('rd3',h('style',null,css+layersCss),
          div('rd-head',div('rd-bar',div('rd-brand',icon('logo',23)),div('',h('h2',null,'Recall Desk'),div('rd-badge',(data.settings.mode==='agent'?'五级记忆':'兼容模式')+' · 0.6.2'))),
            select('工作区',data.workspace,Object.fromEntries(data.spaces.map(s=>[s,s])),switchSpace,'rd-window'),
            button('',()=>load(),'rd-icon','refresh',{'aria-label':'刷新记忆',title:'刷新记忆'})),
          div('rd-usage',
            div('rd-head',div('',small('上轮记忆用量 · 估算值'),div('rd-number',h('span',{className:'rd-big'},u?num(u.cost):'—'),' / '+num(u?.budget??cap)+' token')),
              div('rd-small',h('p',null,num(c.active)+' 条有效记忆 · '+num(c.pending)+' 轮待整理'),
                h('p',null,'已归档 '+num(c.archived)+' 轮 · '+num(c.watch)+' 条观察中'))),
            div('rd-meter',h('i',{style:{width:Math.min(100,u?.budget?100*u.cost/u.budget:0)+'%'}})),
            small(u?stamp(u.time)+'　'+(data.settings.mode==='agent'?('一级 '+num(u.first_cost)+' · 读取 '+u.calls+' 次'+(u.depth?' · 最深 L'+u.depth:'')):(u.fact_count+' 条概要 · 补搜 '+u.rounds+' 轮'))+' · '+u.turn_count+' 段原文':'开始一次新对话后，这里会显示本工作区的记忆用量。'),
            data.settings.mode==='agent'&&data.settings.archiveText&&data.settings.automaticMemory&&data.settings.toolAccess!=='off'&&
              h(Decisions,{key:data.workspace,data,call,load,tell})),
          c.isolated>0&&div('rd-bar',button(num(c.isolated)+' 条隔离待核对',async()=>{
            await load({page:0,kind:'',project:'',search:'重复内容待核对',status:'paused',pinned:false})
            tab('记忆库')
          },'rd-plain')),
          div('rd-tabs',...['记忆库','项目','预览','设置'].map(label=>button(label,()=>tab(label),'',null,{'aria-pressed':page===label}))),
          notice&&h('div',{role:notice.error?'alert':'status',className:'rd-feedback rd-bar'+(notice.error?' rd-danger':'')},
            div('rd-grow',notice.text),button('',()=>show(null),'rd-icon','close',{'aria-label':'关闭通知'})),
          data.lastOrganizer&&!data.lastOrganizer.ok&&page==='设置'&&div('rd-note','最近一次辅助模型未完成，原文和本地规则结果仍已保留。'),
          page==='记忆库'&&h(HistoryImport,{data,call,load}),
          page==='记忆库'&&h(Library,{key:data.workspace,data,state,load,call,mutate}),
          page==='项目'&&h(Projects,{key:data.workspace,items:data.projects,
            save:value=>mutate({action:'project',value},'已保存项目'),filter:async project=>{
              await load({project,page:0,search:'',kind:'',status:'',pinned:false});tab('记忆库')
            }}),
          page==='预览'&&h(Preview,{key:data.workspace,data,call}),
          page==='设置'&&h(Settings,{data,save:(value,confirmed)=>mutate({action:'settings',value,confirmCloud:confirmed,confirmGlobal:confirmed},'设置已保存，下次请求生效'),
            run:async()=>{if (await mutate({action:'organize'},'已启动整理，可稍后刷新查看结果')) setTimeout(()=>load(),500)}}))
      }
      ctx.slots.inject('settings.section',()=>ctx.slots.register({
        name:'settings.section',id:'recall-desk',order:18,label:()=> 'Recall Desk',
      },Page))
      ctx.slots.inject('settings.section.icon',()=>ctx.slots.register({
        name:'settings.section.icon',id:'recall-desk',
      },()=>icon('logo',16)))
    }
    return {inject:['slots','connection'],apply}
  },
})
