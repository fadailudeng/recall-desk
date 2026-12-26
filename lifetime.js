// The model chooses whether a record is time-bound. Resolve calendar terms
// against the source turn, in local time, even for a late import or a queue.
export const PHASES=Object.freeze({
  open:'未解决',planned:'已有方案',working:'解决中',resolved:'已解决',reopened:'再次出现',
})
export const expired=(f,now)=>f.valid_until!=null && f.valid_until<=now
export const historical=(f,now)=>expired(f,now)||f.phase==='resolved'
export const phaseLabel=f=>PHASES[f?.phase]||''
export const pad=n=>String(n).padStart(2,'0')
export function localDay(time) {
  const d=new Date(time)
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
}
export function localMinute(time) {
  const d=new Date(time)
  return localDay(time)+'T'+pad(d.getHours())+':'+pad(d.getMinutes())
}
export function untilLabel(time) {
  if (time==null) return ''
  const d=new Date(time)
  return d.getHours()===0 && !d.getMinutes() && !d.getSeconds() && !d.getMilliseconds() ?
    localDay(time-1)+' 结束':'至 '+localMinute(time).replace('T',' ')
}
export function stage(f,now) {
  const labels=[]
  if (f.status==='retired') labels.push('历史')
  if (f.guarded===2) labels.push('待核对原文')
  if (expired(f,now)) labels.push('已过期')
  if (phaseLabel(f)) labels.push(phaseLabel(f))
  return labels.join(' · ') || (f.status==='active'?'当前':'观察中')
}
const periods={
  '今天':'today','今日':'today','今晚':'today','明天':'tomorrow','明日':'tomorrow','明晚':'tomorrow','后天':'day_after_tomorrow',
  '本周':'this_week','这周':'this_week','这星期':'this_week','下周':'next_week','下星期':'next_week',
  '本月':'this_month','这个月':'this_month','下个月':'next_month','下月':'next_month','今年':'this_year','本年':'this_year',
}
const relative=/今天|今日|今晚|明天|明日|明晚|后天|本周|这周|这星期|下周|下星期|本月|这个月|下个月|下月|今年|本年/g
const dayWords={today:0,tomorrow:1,day_after_tomorrow:2}
const weekWords={this_week:0,next_week:1}
const monthWords={this_month:0,next_month:1}
function localEnd(start,period) {
  const d=new Date(start)
  d.setHours(0,0,0,0)
  if (Object.hasOwn(dayWords,period)) d.setDate(d.getDate()+1+dayWords[period])
  else if (Object.hasOwn(weekWords,period)) d.setDate(d.getDate()+7-(d.getDay()+6)%7+7*weekWords[period])
  else if (Object.hasOwn(monthWords,period)) d.setMonth(d.getMonth()+1+monthWords[period],1)
  else if (period==='this_year') d.setFullYear(d.getFullYear()+1,0,1)
  else throw new RangeError('有效期需要具体日期、当地时间或有效的相对期限')
  return d.getTime()
}

// A day without a clock includes the entire local day. An explicit instant
// is an exclusive cutoff. Reject rolled-over dates, e.g. February 30.
export function deadline(input,at) {
  if (input==null || input==='' || input==='none') return null
  if (typeof input!=='string') throw new RangeError('有效期格式有误')
  const value=input.trim()
  const m=value.match(/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?)?$/)
  if (!m) return localEnd(at,periods[value]||value)
  const [,yy,mm,dd,hour='00',minute='00',second='00',zone]=m
  const check=new Date(Date.UTC(+yy,+mm-1,+dd))
  if (+yy<1900 || +yy>9998 || check.getUTCFullYear()!==+yy || check.getUTCMonth()!==+mm-1 ||
      check.getUTCDate()!==+dd || +hour>23 || +minute>59 || +second>59) throw new RangeError('有效期日期或时间无效')
  if (!m[4]) return new Date(+yy,+mm-1,+dd+1).getTime()
  const result=Date.parse(value.replace(' ','T'))
  if (!Number.isFinite(result) || (!zone && localMinute(result)!==value.replace(' ','T').slice(0,16)))
    throw new RangeError('有效期时间或时区无效')
  return result
}

// Lightweight calendar safety net for unambiguous legacy statements. Ignore
// past anecdotes, standing habits and multi-date spans that require judgment.
export function inferPeriod(text,state='') {
  if (!text || /(?:每[天周月年]|每日|每逢|已[经于]|以后一直|从.+开始|长期|平时|经常|一般|喜欢|习惯|昨天|上个月|上次)/.test(text)) return ''
  const terms=[...new Set(text.match(relative)||[])]
  if (terms.length!==1) return ''
  if (!['plan','decision','correction'].includes(state) && !/考试|会议|面试|截止|限期|有效|之前|为止|到期|要去|准备|计划|提醒|预约|安排|临时|仅限|只在/.test(text)) return ''
  return periods[terms[0]]
}

export function validity(text,state,raw,at) {
  if (raw==='none') return null
  if (raw!=null && typeof raw!=='string') throw new RangeError('有效期格式有误')
  const inferred=inferPeriod(text,state)
  // A host model may supply a stale absolute date for a relative statement.
  // Keep a specific time on the correct day; never slide a stale plan to now.
  if (inferred && Object.hasOwn(dayWords,inferred)) {
    const end=deadline(inferred,at)
    if (raw) {
      const proposed=deadline(raw,at)
      if (proposed!=null && localDay(proposed-1)===localDay(end-1)) return proposed
    }
    return end
  }
  return deadline(raw || inferred,at)
}

export function datedText(text,f) {
  if (f.valid_until==null) return text
  const at=f.created||f.updated
  return text.replace(relative,word=>{
    const period=periods[word]
    return Object.hasOwn(dayWords,period)?localDay(localEnd(at,period)-1):
      '截至'+localDay(localEnd(at,period)-1)
  })
}

// Guard only obvious unsafe transitions. Choosing and associating an issue
// remains the conversation model's job.
export function proposedPhase(raw,text) {
  if (!raw || raw==='none') return ''
  if (typeof raw!=='string' || !Object.hasOwn(PHASES,raw)) throw new RangeError('未知的问题进度')
  if (raw==='resolved') {
    const uncertain=/(?:还没|仍未|未能|没有|并未|未曾|没能|尚未|不算|不能|无法|不行|失败|没用|仍然|不成功|不确定|没解决|未验证|不代表|不一定|还不|没好|未解决|未完成|不表示|不认为|不说明|不是说|不等于|不意味着|并非|没通过|没过|没修|没收到|又(?:出错|报错|坏|出现|卡|不)|not yet|didn't|doesn't|failed|unresolved|not (?:resolved|fixed|working))/i
    const intent=/打算|尝试|准备|计划|也许|或许|可能|如果|要是|假如|假设|要不|考虑|想试|试试看|应该能|希望|可以试|估计|理论上|试试|[?？]|\b(?:might|plan to|could|if)\b/i
    const outcome=/解决了|已解决|已修复|修好|跑通|成功|生效了|搞定|搞好|恢复正常|正常(?:使用|工作|运行|接收)|收到(?:了|通知)|验证通过|实测通过|装好.{0,20}(?:能|收到|可以)|(?:现在|已经|终于).{0,10}(?:能|可以).{0,24}了|已完成并|问题消失|不再出现|\b(?:resolved|fixed|works now)\b/i
    // An account may include the earlier failure as well as a verified
    // outcome. A later explicit reversal takes precedence in either direction.
    const latest=text.split(/[，。；,;]\s*(?:但(?:是)?|后来|不过|现在|最后|目前|然而|结果)/).at(-1)
    const evidence=outcome.test(latest) || uncertain.test(latest) ? latest:text
    if (/没动手|未动手|还没开始|还没试|尚未开始|未实施|还没实施/.test(evidence)) return 'planned'
    if (uncertain.test(evidence)) return 'working'
    if (intent.test(evidence) && !/实测通过|验证通过|已确认.{0,12}(?:解决|恢复|成功)/.test(evidence)) return 'planned'
    if (!outcome.test(evidence)) return 'working'
  }
  return raw
}
