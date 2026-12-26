// Recording decisions (0..3 on a turn) and event relationships (0..3 on a
// save) are independent. Never infer the latter by parsing the user's words.
export const RETELL=0, OCCURRENCE=1, PROGRESS=2, UNCERTAIN=3
export const eventGuide='事件另填eventType：0旧事重述，1新发生，2进展，3不确定只留quote。1的eventCount只填本轮新增次数，默认1，累计总数勿重复相加。'

// A candidate confirmation can refine the initial classification. Missing
// fields preserve the original count only if the relationship stays the same.
export function eventFields(raw,previous={}) {
  const explicit=raw.eventType!==undefined
  const legacy=raw.newEvent!==undefined
  if (explicit && ![RETELL,OCCURRENCE,PROGRESS,UNCERTAIN].includes(raw.eventType)) return null
  if (legacy && typeof raw.newEvent!=='boolean') return null
  if (explicit && legacy && (raw.eventType===OCCURRENCE)!==raw.newEvent) return null
  const type=explicit?raw.eventType:legacy?
    (raw.newEvent?OCCURRENCE:raw.phase?PROGRESS:RETELL):previous.eventType
  if (type===undefined) return raw.eventCount===undefined?{}:null
  const count=raw.eventCount===undefined?
    (type===OCCURRENCE?(previous.eventType===type?previous.eventCount??1:1):0):raw.eventCount
  if (!Number.isSafeInteger(count) || (type===OCCURRENCE?(count<1||count>2147483647):count!==0)) return null
  return {eventType:type,eventCount:count}
}

// Legacy queued items have only newEvent or episode. Preserve their
// original first-report convention without rescoring any old database rows.
export function eventContribution(item,first) {
  const fields=eventFields(item)
  if (!fields) return 0
  if (fields.eventType!==undefined) return fields.eventCount
  return first && item.episode ? 1 : 0
}
