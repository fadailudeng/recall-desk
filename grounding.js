// Prefer an intact evidence clause to a paraphrase that lost a condition,
// time, quantity, negation or qualification. These are conservative guards,
// not general semantic entailment.
const negative=/(?:不|别|拒绝|禁止|反对|讨厌|还没|没(?:法|有|学|用|做|掌握|写|懂|接触|试)|无法|未(?:曾|能|会|学|做|完成|接触)|从未|无意|避免|勿|并非|\b(?:never|not|no|dislike|without|cannot)\b|n['’]t\b)/i
const limited=/(?:仅|才开始|只(?:有|用|在|写|学|会|做|能|是|要|需要|看|想)|初学|新手|刚接触|入门|一点|基础|还在学|尝试|可能|希望|也许|假如|如果|除非|的时候|时才|曾经|以前|\b(?:only|beginner|might|sometimes|used to)\b)/i
const mastery=/精通|擅长|熟练|掌握|专家|老手|高手|资深|专业级|非常熟悉|经验丰富|\b(?:expert|mastered|fluent|proficient)\b/i
const boundaries=/[。！？!?\n；;]/
const adjacent=/[，,：:。！？!?\n；;\s]/

export function intactQuote(source,quote) {
  if (!quote) return false
  // Check each possible match to avoid accepting a suffix of a negated
  // statement. No extra text can be invented by widening the selected span.
  for (let at=source.indexOf(quote);at!==-1;at=source.indexOf(quote,at+1)) {
    const left=source.slice(0,at).split(boundaries).at(-1)
    const right=source.slice(at+quote.length).split(boundaries)[0]
    const before=left.trimEnd()
    const after=right.trimStart()
    if (/(?:不|没|没有|从未|不再|并非|不是|不能|不要|不会|杜绝|别|避免|禁止|拒绝|不想|无需|并不|从不|无意|\bnot|\bnever|n['’]t)[，,：:]*$/i.test(before)) continue
    if (before && !adjacent.test(before.at(-1)) && (negative.test(before)||limited.test(before))) continue
    if (after && !boundaries.test(quote.at(-1)) && /^(?:[，,]?\s*)?(?:但|其实|不过|然而|除外|以外|才|除非|仅限|只是|是假的|是玩笑|(?:只是|是|纯属)?开(?:个|了个)?玩笑|并不|还不|还没|没学)/.test(after)) continue
    if (/^(?:如果|除非|假设|要是|只有|仅在|只在|当我)/.test(before) && !limited.test(quote)) continue
    return true
  }
  return false
}

export function consistency(quote,brief='',topic='') {
  const claim=(brief+' '+topic).trim()
  const conditional=/只在|仅在|只有|除非|如果|要是|假如|时才|才会|以前|曾经|过去|前提是|\b(?:only if|unless|used to)\b/i
  const unsafe=!!claim && (
    (brief && conditional.test(quote) && !conditional.test(brief)) ||
    (brief && negative.test(quote)!==negative.test(brief)) ||
    (negative.test(quote) && /喜欢|想要|偏好|决定|希望|可以|需要/.test(topic) && !negative.test(topic)) ||
    (mastery.test(claim) && (!mastery.test(quote) || negative.test(quote))) ||
    (/讨厌|厌恶|反感/.test(quote) && /喜欢|热爱|偏好/.test(claim)) ||
    (/喜欢|喜爱|热爱/.test(quote) && !negative.test(quote) && /讨厌|厌恶|不喜欢/.test(claim)) ||
    (/从未|尚未|还没|不会|不懂|只会|不熟/.test(quote) && /精通|掌握|熟悉|已学会|会写/.test(claim)) ||
    (limited.test(quote) && /总是|一律|永远|已经学会|一直都|完全掌握/.test(claim)) ||
    (/计划|打算|准备去|想学|希望学|考虑学/.test(quote) && /已完成|已掌握|学会了|已解决/.test(claim))
  )
  if (unsafe) return {cue:'',topic:'',guarded:true}
  // Keep the user's exact qualified wording even when both sentences contain
  // a negative. "I know X but not Y" must not become "I know Y but not X".
  const obstacle=/(?:没法|无法|看不到|看不了|查不到|不清楚|不知道|不能|不在|有没有)/
  if (brief && !quote.includes(brief) && (negative.test(quote)||limited.test(quote)) &&
      !(obstacle.test(brief) && obstacle.test(quote) && !/掌握|熟练|喜欢|讨厌|会写|不会写/.test(brief))) {
    return {cue:'',topic,guarded:true}
  }
  return {cue:brief,topic,guarded:false}
}
