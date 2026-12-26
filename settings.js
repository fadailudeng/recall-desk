// One schema for validation, the desktop panel and offline tools.
// In agent mode each level is a cumulative allowance for the current turn.
const option = (section, label, value, min, max, unit) => ({ section, label, value, min, max, unit })

export const OPTIONS = {
  mode: { ...option('五级记忆','记忆方式','agent'), choices:{
    agent:'当前对话模型 · 五级记忆',local:'本地规则 · 兼容 0.3',
  } },
  level1: option('五级记忆','一级 · 基础认知',500,64,49997,'token'),
  level2: option('五级记忆','二级 · 经历与习惯',1500,65,49998,'token'),
  level3: option('五级记忆','三级 · 项目和困难',3000,66,49999,'token'),
  level4: option('五级记忆','四级 · 经过与决策',6000,67,50000,'token'),
  budget: option('五级记忆','五级 · 原文与总上限',10000,0,50000,'token'),
  confidenceFloor: option('写入','长期记忆最低置信度',75,1,100,'分'),
  usesToRise: option('遗忘','升一级所需的有效使用',3,1,100,'次'),
  automaticMemory: option('写入', '自动整理新对话', true),
  archiveText: option('写入', '归档聊天原文', true),
  persistentScore: option('写入', '长期记忆阈值', 70, 40, 100, '分'),
  instantScore: option('写入', '立即记忆阈值', 90, 40, 100, '分'),
  watchScore: option('写入', '暂存观察阈值', 40, 0, 99, '分'),
  watchDays: option('写入', '观察期', 14, 1, 365, '天'),
  automaticRecall: option('回忆', '自动带入记忆', true),
  association: option('回忆', '联想相关经历', true),
  recentClues: option('回忆', '保留近期经历线索', true),
  globalProfile: option('回忆', '跨工作区使用个人概要', false),
  toolAccess: { ...option('回忆','记忆工具说明','auto'), choices:{
    auto:'标准',always:'兼容旧工具',off:'不提供',
  } },
  crossWorkspace: option('回忆', '允许工具在明确要求时查询所有工作区', true),
  extraSearches: option('回忆', '最多自动补搜', 2, 0, 4, '轮'),
  readingBudget: option('回忆', '单次深度回查预算', 4000, 512, 20000, 'token'),
  semantic: option('回忆', '查重和深度回查使用本机 BGE-M3', false),
  background: option('整理', '在后台批量整理', true),
  reviewMode: { ...option('整理','漏判断复查方式','manual'),choices:{
    manual:'手动 · 默认不调用模型',ollama:'自动 · 本机 Ollama',deepseek:'自动 · DeepSeek Flash',
  } },
  reviewBatch: option('整理','复查批量',8,2,16,'轮'),
  everyTurns: option('整理', '累计对话触发', 10, 1, 500, '轮'),
  idleMinutes: option('整理', '空闲触发', 5, 1, 1440, '分钟'),
  everyTokens: option('整理', '累计文字触发', 5000, 100, 1000000, 'token'),
  organizer: { ...option('整理', '辅助整理模型', 'rules'), choices: {
    rules: '仅本地规则', ollama: '本机 Ollama', deepseek: '额外调用 DeepSeek Flash',
  } },
  ollamaModel: option('整理', '本机整理模型', 'qwen3.5:4b'),
  decay: option('遗忘', '随时间降低活跃度', true),
  reinforce: option('遗忘', '重复确认时加深记忆', true),
  coreDays: option('遗忘', '身份与偏好半衰期', 365, 1, 36500, '天'),
  skillDays: option('遗忘', '技能与经历半衰期', 180, 1, 36500, '天'),
  projectDays: option('遗忘', '项目半衰期', 30, 1, 36500, '天'),
  recentDays: option('遗忘', '近期话题半衰期', 7, 1, 36500, '天'),
  temporaryDays: option('遗忘', '临时事项半衰期', 1, 1, 36500, '天'),
}

export const defaults = Object.freeze(Object.fromEntries(Object.entries(OPTIONS).map(([k, x]) => [k, x.value])))

export function settings(...layers) {
  const values = { ...defaults }
  for (const layer of layers) for (const [k, v] of Object.entries(layer ?? {})) {
    if (!Object.hasOwn(OPTIONS, k)) continue
    const s = OPTIONS[k]
    if (typeof v !== typeof s.value ||
      (typeof v === 'number' && (!Number.isSafeInteger(v) || v < s.min || v > s.max)) ||
      (s.choices && !Object.hasOwn(s.choices, v)) ||
      (k === 'ollamaModel' && !/^[\w][\w./:-]{0,119}$/.test(v))) {
      throw new RangeError('请检查设置「' + s.label + '」')
    }
    values[k] = v
  }
  if (values.watchScore > values.persistentScore || values.persistentScore > values.instantScore) {
    throw new RangeError('请保持 观察阈值 ≤ 长期阈值 ≤ 立即阈值')
  }
  if (!(values.level1<values.level2 && values.level2<values.level3 && values.level3<values.level4)) {
    throw new RangeError('一级到四级的读取额度需要逐级增加')
  }
  return values
}

export const LEVELS = ['','基础认知','经历与习惯','项目和困难','经过与决策','原文证据']

// The existing 0.3 total slider may be below an individual default or zero.
// Never increase the user's chosen total during an upgrade.
export const ceiling = (cfg,n) => Math.min(cfg.budget,n===5 ? cfg.budget : cfg['level'+n])

export const DAY = 86400000
export const GROUPS = { core: '个人', skill: '经历', project: '项目', recent: '近期', temporary: '临时' }
export const STATES = {
  fact: '自述', preference: '偏好', decision: '已确认', plan: '计划', idea: '构想',
  reported: '执行报告', verified: '已核实', inferred: '推断', note: '笔记', correction: '更正',
}

export function activity(row, cfg, now) {
  if (!cfg.decay || row.permanent) return row.score
  const strength = cfg.reinforce ? 1 + Math.min(7, Math.log2(1 + row.boosts)) : 1
  const elapsed = Math.max(0, now - row.activated)
  return row.score * Math.pow(2, -elapsed / (DAY * cfg[row.kind + 'Days'] * strength))
}

// Deliberately conservative for ordinary Chinese prose. The provider, model, punctuation
// and chat framing determine actual usage, so expose this as an estimate, never billing.
export function tokens(value) {
  if (!value) return 0
  let n = 0
  for (const [part] of value.matchAll(/[a-zA-Z]+|[0-9]+|[ \t]+|./gsu)) {
    const c = part.codePointAt(0)
    if (c > 0xffff) n += 3
    else if (c > 127) n += /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u.test(part) ? 1 : 2
    else if (part.length === 1) n++
    else n += Math.ceil(part.length / 3)
  }
  return n
}
