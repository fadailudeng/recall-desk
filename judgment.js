import { banter, safe, privateTurn, splitText, personalSlot, slotOf } from './extract.js'

// Reliability concerns the source, not the importance or truth of a claim.
// Replaying an injection, or ten messages in one chat, does not add witnesses.
export function confidence(speaker,state,count=1) {
  const n=Math.max(1,count)
  if (speaker==='manual') return 100
  if (speaker==='user') {
    const base=state==='correction'?99:state==='decision'||state==='verified'?97:
      state==='idea'?82:state==='plan'?91:95
    return Math.min(99,base+n-1)
  }
  if (speaker==='model'||speaker==='pattern') return Math.min(86,Math.round(30+16*Math.log2(n)))
  return Math.min(79, (speaker==='note'?66:57)+Math.round(4*Math.log2(n)))
}

export function eligible(input,score,cfg,n) {
  if (input.speaker==='manual'||input.explicit && input.speaker==='user') return true
  if ((input.state==='inferred'||input.speaker==='pattern') && n<3) return false
  if (input.agent) {
    const certainty=input.speaker==='model'?Math.min(86,Math.round(input.certainty+16*Math.log2(n))):
      Math.min(99,input.certainty+Math.min(8,n-1)*3)
    if (certainty<cfg.confidenceFloor) return false
  }
  return score>=cfg.persistentScore
}

const patterns=[
  ['辅导方式','学习时可能更偏好先拿提示，自己尝试后再看完整解答。',
    /给.{0,5}(?:提示|线索|一点思路)|只.{0,4}(?:要|说|讲).{0,3}(?:思路|提示)|不要.{0,5}(?:答案|解法|完整代码)|别.{0,5}(?:答案|完整代码)|先让我自己(?:试|写|想)|我想自己(?:试|写|做)/, ['学习','偏好'],['教学']],
  ['原理讲解','讲解时可能希望先弄懂原理和推导过程。',
    /讲.{0,4}(?:底层|原理|推导)|从头推导|推导一下|解释.{0,4}原理|先讲清楚为什么/,['学习','偏好'],['教学']],
  ['验证习惯','交付前可能重视实际运行结果和可核对的依据。',
    /实际跑.{0,5}(?:看|试|测)|实测一下|先验证一下|给.{0,5}(?:测试记录|测试结果|原始出处|验证过程)|你.{0,3}跑过.{0,3}(?:吗|没)/,['偏好','验收'],['接续']],
]

export function observations(question,facts) {
  if (!safe(question) || banter(question) || privateTurn(question) || question.length>500) return []
  const sentences=splitText(question).filter(x=>!/^(?:如果|假|比如|据说|他说|她说|你说|[「“"]|不要给.{0,3}提示|别给.{0,3}提示)/.test(x))
  const result=[]
  for (const [slot,text,re,tags,scenes] of patterns) {
    if (sentences.some(s=>re.test(s)) && !facts.some(f=>f.speaker==='user' && slotOf(f.text)===slot)) {
      result.push({kind:'core',state:'inferred',speaker:'pattern',score:70,project:'',slot,text,tags,scenes})
    }
  }
  return result
}

export function keepSlot(kind,state,speaker,body,custom) {
  if (speaker==='pattern') return custom
  if (speaker==='model'||speaker==='assistant') return ''
  const slot=custom ?? slotOf(body)
  if (speaker==='note') return slot
  if (state==='plan' && slot==='升学与就业') return slot
  if (!['decision','correction','preference','fact','verified'].includes(state)) return ''
  // Do not retire a project decision when a person mentions a skill.
  if (kind==='skill' && !personalSlot(slot)) return ''
  return slot
}

export function isReason(text) {
  return /^(?:主要|最初|之所以|是|当时|我|其实|一个|直接|根本|补充一下|补充|还有个|首先|另外|[，, ：:]){0,5}(?:因为|由于|原因|理由|考虑到|为了|担心|顾虑|怕|这样可以|受限于)|^(?:because|the reason|due to)\b/i.test(text.trim())
}
