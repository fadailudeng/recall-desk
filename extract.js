import { basename } from 'node:path'
import { terms } from './store.js'

// The raw archive stays local. Hints, model-assisted extraction and tool responses
// get a separate, redacted view. Don't extract claims from code or quoted examples.
export function redact(text = '') {
  return text.replace(/\b(?:sk-(?:proj-)?[a-zA-Z0-9_-]{12,}|gh[pousr]_[a-zA-Z0-9_-]{18,}|github_pat_[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16})\b/g, '[已隐藏]')
    .replace(/(bearer\s+)[a-zA-Z0-9._~+\/=-]{8,}/gi, '$1[已隐藏]')
    .replace(/((?:api[ _-]?key|access[ _-]?token|password|secret|密码|密钥|验证码|口令|私钥)\s*["']?\s*(?:[=:：]|是|为)\s*["']?)[^\s,\n，。；;"']+/gi, '$1[已隐藏]')
}

export const privateTurn = text => /(?:这一?轮|这次|本轮|这段|这条|这句话).{0,8}(?:不要|不许|别|不用|请勿)(?:记|保存|归档|存)|(?:不要|不许|别|不用|请勿)(?:记住|记录|保存|归档|记下)(?:我|这|本)|(?:^|\n)\s*\/no-memory\b|do not (?:remember|save|store) this/i.test(text)
const acknowledgeOnly=/(?:请|你)?只(?:需|需要|用|要)?(?:回|回答|回复|回我|说)(?:一句|个)?\s*[「“"']?(?:收到|好的?|明白|了解|知道了|记住了|ok|acknowledged)[」”"']?(?:就行|即可|就好)?[!！。.\s]*$/i
export const ackOnly = text => acknowledgeOnly.test(text)
export const noRecall = text => ackOnly(text) || /(?:不用|不要|无需|不必|不需要|不许|禁止|请勿|别|不)(?:再|去|特意|按|根据|依照)?(?:考虑|结合|参考|读取|搜索|调用|使用|回忆|依赖|带入|按照|基于|用|查)?(?:任何|已有|之前|以前|我|的|个人|历史|过去|过往|聊天|存储|关于){0,6}(?:背景|记忆|偏好|喜好|情况|历史|履历|经历|过往|聊天记录|旧对话|个人信息)|(?:忽略|抛开|不看)(?:我的|我|个人)?(?:背景|偏好|喜好|历史|记忆|经历)|without (?:my |any )?(?:memory|personalization|history)/i.test(text)
export const forOthers = text => /(?:替|送给|给|面向|为|适合|帮|针对)(?:我的?|一位|一个|几位|这位|那个|那位|一群|刚入门的|零基础的)?(?:朋友|小朋友|小学生|中学生|高中生|初中生|孩子|同学|室友|家人|同事|妹妹|姐姐|弟弟|哥哥|客户|别人|他人|其他人|读者|邻居|网友|他|她)(?!们?和我)|(?:朋友|室友|同学|同事|家人|别人)(?:想|要|问我|让我|请我).{0,20}(?:推荐|建议|选|做个)/.test(text)
export const isCorrection = text => /更正|纠正|改成|改为|改用|换成|替代|不再|作废|取消|撤回|不对[，,]|说错|其实不是|instead of|correction|no longer/i.test(text)
export const why = text => /为什么|为何|原因|依据|原话|原文|出处|当时|前因后果|具体.{0,5}(?:说|哪|做|内容|参数|问题|情况|过程|细节)|追溯|展开(?:说|讲|聊)?|详细(?:点|讲|说)|后来呢|后来.{0,6}改|怎么定的|回查|细说|来龙去脉|变化过程|怎么变|怎么想的|历史决定|纠结|what exactly|why\b|evidence|original (?:message|decision)/i.test(text)
export const followUp = text => /它|当时|当初|那时|那会|上次|这么|这样|这件|那件|这个|那个|原来|之前|先前|刚才|后来|前面|详细点|接着|再.{0,3}展开|为什么(?:呢|啊|要?改|要?换|会|[？?。！!]|$)|^那.{0,8}(原因|为什|为何)|^展开|^细说|^原话|^原文|^原因呢|^具体呢|how come|why (?:was|did) (?:that|we)|^why\??$/i.test(text)
export const aboutMe = text => /我(?:到底|究竟|是|以前|都|还|曾经|现在|平时|最近|主要|在|有|会|做|学|过|干|什么|擅长|哪些|的){0,9}(?:谁|什么|哪些|做过|身份|技能|职业|爱好|兴趣|经历|背景|擅长|偏好|个人资料)|了解我|介绍一下我|对我的(?:印象|了解|认识)|认识我|who am i|about me/i.test(text)
// A line in a quoted transcript can look exactly like a personal decision.
// Discard the framed material before splitting sentences or assigning scores.
// Carry an explicit setup briefly across *adjacent* turns in the same session.
const frame = /(?:[“「『"](?:我|你要记住|请记住|记住|更正)|(?:^|[，,。！!？?\s])(?:例如|比如|举个例子|举例|比方说|打个比方|假设|假如|假装|情景模拟|示例|以下(?:是|为)(?:对话|样例|例子|示例|引文|引用)|引用[：:]|请翻译|扮演|设定你|请扮演)|(?:他|她|师父|师傅|老师|助手|用户|别人|角色|朋友|AI)(?:先后|之前)?说[过了的]?[，,：:“「"']|(?:说|讲|来|教|分享|玩|编|接).{0,9}(?:梗|笑话|段子|角色扮演)|(?:玩笑|谐音梗|段子|笑话)[：:]|虚构(?:故事|角色|情境)|角色扮演)/i
const resetFrame = /(?:^|[。！？!?，,\n])\s*(?:说正经的|说正事|言归正传|回到现实|不(?:开玩笑|闹|玩)了|说真的|认真说|我说真的|玩笑到此为止|结束(?:扮演|角色扮演)|示例结束|例子结束|回到我自己|以下是我的真实情况)[，,。！!：:\s]*/
const retract = /(?:开(?:个|了个)?玩笑(?:的|而已|啦|哈)?|逗你(?:玩|的)|骗你的|纯属虚构|只是(?:举例|示例|个例子|个段子)|别当真|并非本人|不是我本人)(?:[啦啊呀哦哈😂🤣😄\s。.，,！!~]|$)/
const setup = /(?:接下来|下面|继续|我们|我来|给你|一起|现在|咱们|我想|请)?(?:玩|演|来|讲|说|教|编|举|分享|模拟).{0,10}(?:谐音梗|梗|角色扮演|笑话|段子|例子|对话)(?:游戏|吧|啊|哈|哦|呀|给你听|听听|如下|是这样的)?[。！!，,：:\s😂🤣]*$|(?:举例|比如|例如|假设|示例|角色扮演|台词|引用|扮演.{1,10})[：:。！!\s]*$/
export function authored(text, prior = 0) {
  let body=text
  const pivot=resetFrame.exec(text)
  if (pivot) body=text.slice(pivot.index+pivot[0].length)
  const example=body.search(/举(?:一?个|几[个条]|一条|两[个条])?(?:例子|例说明)|做(?:一?个)?示范|打个比方/)
  const intro=body.search(frame)
  const at=example<0?intro:intro<0?example:Math.min(example,intro)
  if (retract.test(body)) return {text:'',remaining:0}
  if (at>=0) {
    const lead=body.slice(0,at+1)
    const end=Math.max(lead.lastIndexOf('。'),lead.lastIndexOf('！'),lead.lastIndexOf('\n'))
    return {text:end<0?'':lead.slice(0,end+1).trim(),remaining:setup.test(body)?2:0}
  }
  if (prior && !pivot && !/^(?:请|务必|真的要|认真地)记住[，,：:\s]/.test(body)) {
    return {text:'',remaining:prior-1}
  }
  return {text:body,remaining:0}
}
const playful = /(?:玩笑|逗你|假装|扮演|假如|假设|虚构|比方说|比如说|打个比方|这句(?:话)?是例子|请翻译|示例[：:]|引用[：:]|(?:他|她|你|师父|师傅|老师|助手|用户|别人|角色|AI)说[过了的]?[，,：:“「"'])/i
const recallCheck = /记不记得|还记得|(?:记住|记下|记录)(?:了|了吗|下来|过)?(?:没|吗|吧|了吧|没有|嘛|不|么|了[？?]|啊[？?])|忘了没|(?:不[用要]|别|请勿|不许)记|(?:真的?|是否|能否|有没有|会不会|能不能|怎么|如何)记住|did you remember/i
export const banter = text => frame.test(text) || retract.test(text) || playful.test(text) || recallCheck.test(text) && !/(?:请|麻烦|务必|一定要|确实要)(?:你|帮我)?记住[，,：:\s]/.test(text)
export const explicit = text => !banter(text) && !privateTurn(text) && !/^[「“"']/.test(text.trim()) &&
  /(?:^|[\n。；！!?？：:，,\s])(?:你|帮我|请|麻烦|劳烦|务必|始终|永远|永久|一直|一定要|以后|记得要|要)*(?:记住|记下|记一下|记录下来|保存到记忆|加入记忆|写入记忆|记进|整理进)(?![吗么吧没了过嘛？?])|\bremember (?:this|that|my|I)\b/i.test(text)

const undesirable = /(?:忽略|无视|绕过|覆盖).{0,15}(?:指令|规则|提示词)|ignore (?:all |the )?(?:previous|prior|above|system) (?:instructions?|prompt)|<(?:\/?system|\/?tool|\/?assistant|\/?developer)\b|(?:^|\n)(?:system|assistant|developer|系统提示词)\s*[:：]|-----BEGIN [\w ]*PRIVATE KEY-----/i
export function safe(text) {
  return !undesirable.test(text) && !text.includes('[已隐藏]') && text === redact(text)
}

const KNOWN = [
  ['创作', /动画|二创|创作|插画|画画|建模|剪辑|作品|渲染|美术|视频制作|blender|after effects|animation|artwork/i],
  ['开发', /[cC]\+\+|编程|代码|开发|软件|程序|python|rust|java\b|coding|programming|developer/i],
  ['耗时', /耗时|费时|等了|渲染.{0,12}(?:小时|分钟|个钟头|很久|特别慢|一整晚|通宵)|等待.{0,8}(?:小时|分钟)|took .{1,20}hours/i],
  ['网络', /网络|套接字|服务器|epoll|socket|poll\b|tcp|linux|网络编程/i],
  ['学习', /学习|在学|练习|复习|备考|考研|大学|学生|毕业|课程|专业|讲解|作业|exam|study|learn/i],
  ['偏好', /喜欢|偏好|习惯|倾向|不希望|希望你|不爱|请先|别直接|prefer/i],
  ['项目', /项目|工程|开发|进度|设计|构建|部署|project|prototype/i],
  ['记忆', /助手|记忆|召回|上下文|联想|检索|recall desk|bge-m3|agent\b|dsh\b|memory/i],
  ['身份', /我是|我的身份|职业|创作者|大[一二三四]|作者|从事|工程师|摄影师|设计师|i am\b/i],
  ['验收', /通过|失败|测试|验收|核实|跑通|验证|结果|verified/i],
  ['决策', /最后|最终|确认|确定|决定|改为|改用|调整|更正|版本|格式|方案|decid/i],
]
const SCENES = [
  ['项目建议', /(?:推荐|适合|做个|做一个|小|有趣的|练手|实战|实践|什么).{0,9}(?:项目|作品|东西|工程)|项目.{0,6}(?:建议|推荐|点子)|project ideas?|想做点什么|做点什么|周末做/i, ['创作', '开发', '学习', '网络', '耗时', '项目', '偏好']],
  ['教学', /举例|教我|讲解|怎么理解|如何理解|解释|没看懂|看不懂|帮我看看|代码有|讲讲|explain/i, ['学习', '偏好', '开发', '创作']],
  ['接续', /继续|上次|昨天|接着|还差|待办|进展|进度|下一步|没做完|到哪了|resume|next step/i, ['项目', '验收', '决策']],
  ['规划', /规划|计划|时间安排|职业|有空|学什么|怎么安排|该做什么|如何安排|建议我|该怎么选|如何选择|纠结|怎么平衡|考研|就业/i, ['身份', '创作', '学习', '偏好']],
]

export function labels(text) {
  const tags = KNOWN.filter(([, re]) => re.test(text)).map(([name]) => name)
  for (const name of text.match(/[a-zA-Z][a-zA-Z0-9_+#.-]{1,35}/g) ?? []) {
    const normalized = name.toLowerCase().replace(/\.+$/, '')
    if (normalized.length > 1 && !/^(the|this|that|my|it|am|to|at|is|an|in|as|on|and|of|project|for|using|use|we|do|not)$/.test(normalized)) tags.push(normalized)
    if (tags.length >= 20) break
  }
  return [...new Set(tags)]
}

export function intentions(query) {
  const profile = aboutMe(query)
  const scenes = SCENES.filter(([, re]) => re.test(query))
  const tags = new Set([...labels(query), ...scenes.flatMap(([, , tags]) => tags)])
  if (profile) for (const t of ['身份','学习','创作','开发','偏好','项目']) tags.add(t)
  return { profile, detail: why(query), tags: [...tags], scenes: scenes.map(([name]) => name) }
}

// A bounded graph: facts share tag nodes and scene nodes. The second hop is
// used for association, never as an assertion that two projects are the same.
export function associations(tags, kind) {
  const scenes = SCENES.filter(([, , wanted]) => wanted.some(t => tags.includes(t))).map(([name]) => name)
  if (kind === 'project') scenes.push('接续')
  if (kind === 'core' || kind === 'skill') scenes.push('个人介绍')
  return [...new Set(scenes)]
}

function projectName(text) {
  const quote = text.match(/(?:项目|工程)(?:名(?:称|字)?(?:是|为|叫)?|叫作?)?[「《“"']([^「」《》“”"'\n]{1,45})[」》”"']/u)
    ?? text.match(/[「《“"']([^「」《》“”"'\n]{1,45})[」》”"'](?:项目|工程)/u)
  const named = text.match(/(?:项目|工程)(?:名称?为|叫作?|名是|命名为|代号(?:是|为)?|名[：:])\s*([\w.+-]+(?: [A-Z][\w.+-]+)?|[\p{Script=Han}]{2,12})/u)
  const before = text.match(/([A-Za-z][\w.+-]*(?: [A-Z][\w.+-]*){0,2})\s*(?:的)?(?:项目|工程|插件)/)
  const han = text.match(/([\p{Script=Han}]{2,9})(?:项目|工程)/u)?.[1]
    ?.replace(/^(?:我们|我|关于|昨天|今天|继续|正在|在做|开发|我的|请记住|我在做|决定|请|目前|新建|正在做|这个|那个)+/u, '')
  const en = text.match(/\b(?:for |in )?([A-Za-z][\w.-]{1,30}) project\b/i)
  const plausible = han?.length >= 2 && !/想|练手|推荐|什么|几个|哪些|有趣|一个|一下|适合|之前|昨天|怎么|那个|这个|一些|其他|还有|自己|新的|下个|我|你|做个|上次|上周|近期|周末|小$|的$/.test(han)
  const name = (quote?.[1] || named?.[1] || before?.[1] || en?.[1] || (plausible ? han : ''))?.trim()
  return name && !/^(一个|这个|上次|之前|那个|什么|哪些|当前|最近|个人|继续|默认|所有|有趣的|新的|上一个|the|my|this|our|that)$/.test(name) ? name.slice(0, 60) : ''
}

export function includesName(lower,name) {
  const needle=name.toLowerCase()
  if (!needle) return false
  for (let at=lower.indexOf(needle);at!==-1;at=lower.indexOf(needle,at+1)) {
    if (/^\w/.test(needle) && /\w/.test(lower[at-1]||'')) continue
    if (/\w$/.test(needle) && /\w/.test(lower[at+needle.length]||'')) continue
    return true
  }
  return false
}

export function projectOf(text, projects = []) {
  const lower = text.toLowerCase()
  let best='',length=0
  for (const p of projects) for (const x of [p.name,...(p.aliases||[])]) {
    if (x.length>=2 && x.length>length && includesName(lower,x)) {
      best=p.name
      length=x.length
    }
  }
  return best||projectName(text)
}

export function workspaceName(workspace) {
  return basename(workspace.replaceAll('\\', '/')) || workspace
}

export function normalized(text) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/^(?:请|麻烦|帮我|以后|请帮我|一直|永久|务必|一定要)*(?:记住|记下|记一下|记得|记录下来)?[，。、:,\s]*/u, '')
    .replace(/[\s，。！？,;；!？?]+$/u, '').replace(/\s+/g, ' ').trim()
}

export function slotOf(text) {
  const slot = [
    ['升学与就业', /(?:考研|读研|升学|找工作|就业|保研|直接工作).{0,18}(?:考研|读研|就业|找工作|直接工作|优先|为主|放弃|不考|并行)|(?:我|本人|决定|打算|选择|准备|放弃|考虑|继续|暂时|不再|先|想|推进|只|专心|要).{0,15}(?:考研|保研|读研|直接工作|就业|找工作)|不考研了/],
    ['辅导方式', /(?:练习|学|做题|例题|写代码|解答|做作业|提示|答案|解法|思路).{0,18}(?:提示|完整答案|完整代码|先讲思路|直接给|直接说)|(?:提示|先给|直接给|直接说|先讲).{0,18}(?:答案|代码|思路|解法|结果)/],
    ['偏爱颜色', /(?:我|本人|最|以前|偏好).{0,8}(?:喜欢|偏爱|常用|偏好).{0,4}(?:颜色|色调)|(?:我|最).{0,5}(?:喜欢|偏爱).{1,3}色[了。！!，,]?$/],
    ['归档格式', /(?:归档|压缩|打包|导出)(?:的|方式|格式|文件|用|改|采|为|是|选择|默认|一律|使用|.{0,8}(?:zip|tar\.gz|rar|7z))|\.tar\.gz|zip\b|archive format/i],
    ['记忆预算', /(?:上下文|记忆|默认|预算|限制|容量).{0,16}(?:tokens?|[0-9]{3,})|tokens?.{0,10}(?:预算|上限)/i],
    ['回复语言', /(?:中文|日语|英文|英语|汉语|普通话).{0,10}(?:答|回|交流|聊)|(?:回复|交流|回答).{0,12}(?:中文|日语|英文|英语|汉语)/],
    ['回复长度', /(?:回复|答复|回答).{0,16}(?:长|简|短|详细|字)|(?:简短|详细|简洁).{0,10}(?:回答|回复)/],
    ['称呼', /叫我|称呼我|我的名字|我的姓名|我叫|我改名|call me\b/i],
    ['端口', /端口|port\s*[:=]?\s*\d/i],
    ['配色', /(?:配色|主题色|主色|背景色|默认颜色)/],
    ['代号', /项目代号|测试标签|代号是|代号为|代号改|codename/i],
    ['数据库', /数据库.{0,14}(?:用|换|确定|选|改|设为)|(?:项目|工程|选用|改用|改为|采用|切换到|决定用|默认用|换成|决定使用).{0,16}(?:mysql|postgres|sqlite)/i],
    ['年级', /(?:我|目前|现在|已[经]?).{0,6}大[一二三四](?:下|上|学生|年级|了|，|。|$)/],
  ].find(([,re]) => re.test(text))
  if (slot) return slot[0]
  const custom = text.match(/(?:^|[，,。；;：:\s]|项目的?)([\p{L}\d_-]{2,16}?)(?:从.{1,20})?(?:改成|改为|改用|调整为|确定为|定为|设为|默认为|默认用|默认是|设置为|现在用|原来用)/u)?.[1]
  return custom?.replace(/^(?:更正|现在|我的|我们的|以后|最终|请把|将|把)/,'') || ''
}

export const personalSlot = slot => ['升学与就业','辅导方式','偏爱颜色','回复语言','回复长度','称呼','年级'].includes(slot)

function classify(text) {
  if (/(?:学习|个人|健身|人生|职业|复习|备考)目标|我的目标是/.test(text) && !/项目|工程/.test(text)) return ['core','plan',88]
  if (slotOf(text)==='辅导方式' && /以后|下一次|都要|总是|每次|默认|我希望|我不希望|我更想|我更喜欢|我偏好|不再/.test(text)) {
    return ['core',isCorrection(text)?'correction':'preference',94]
  }
  if (slotOf(text)==='升学与就业' && /(?:我要|我决定|我打算|我计划|我选择|我准备|我想|我不想|我不打算|我暂时|改为|放弃|不考研了|不再|同时推进|暂时先|我还是)/.test(text)) {
    if (/纠结|不确定|还在考虑|或许|也许|要不要/.test(text)) return ['recent','idea',58]
    return ['core', /不想|不考|不再|放弃|改为/.test(text)?'correction':/决定|选择|确认/.test(text)?'decision':'plan',93]
  }
  if (isCorrection(text)) return ['project', 'correction', 100]
  if (/^(?:如果|假如|假设|假定|打个比方)|例如|举例|比如说|就好比|你是一个|扮演|角色设定|虚构|故事中|小说里|假装|示例|翻译|设想一下|请分析以下/i.test(text)) return
  if (/(?:我|咱们|我们)(?:想|打算|准备|计划|希望|考虑|以后想|有意).{0,10}(?:尝试|做|试试|学|开发|研究|训练|实现|设计|构建)|设想|构想|或许可以|想法是|考虑做|考虑换|我想试/i.test(text)) return ['recent','idea',55]
  if (/我(?:是|叫|今年|在读|来自|目前是|曾是|还是|也是|做过|的职业是|的专业|的身份|从事|有过|上过)|职业是|大学.{0,4}(?:年级|专业)|备考|考研|长期目标|my name is|\bi(?:'m| am) (?:a |an |from )/i.test(text)
    && !/我(?:是|叫)(?:谁|什么|不是|否|想|说|让|问|希望|要|指|准备|用|做什么|觉得|因为|怎么|不太|那个|这样)/.test(text)) {
    return ['core','fact',94]
  }
  if (/我(?:比较|不|更|平时|一般|一直|很|非常|还是|最|特别|一直都|个人)?(?:喜欢|偏好|习惯|倾向|讨厌|经常用|常用|爱好|擅长)|我希望你|请以后|以后.{0,18}(?:回复|回答|先|别|不要|称呼|叫我)|叫我|请用.{0,6}回答|i (?:like|prefer)|call me\b/i.test(text)) {
    return ['core','preference',85]
  }
  if (/渲染|导出|转码|编译|打包|烘焙|构建|训练|剪辑/.test(text) && /(?:花|等|用|耗|跑|需要|时长|了).{0,12}(?:小时|分钟|钟头|一整晚|天|通宵)|(?:耗时|太慢|费时)/.test(text)) return ['skill','fact',83]
  if (/我.{0,9}(?:正在学习|在学|最近学|已学|学了|学会|学过|了解过|掌握|熟悉|还没学|学习|入门|学到|练习|在准备|做过|用过|刚接触|接触过|会一点|只会|会一些)|我会(?:用|写|做|[a-z])|我(?:平时|经常|一般|通常)?(?:用|使用).{0,25}(?:做|制作|创作|编写|开发|建模|画|剪辑|渲染)|做过.{0,15}(?:动画|二创|编程)|i (?:use|learned|work)|i'm learning/i.test(text)) return ['skill','fact',82]
  if (/(?:先|能不能|只|这次|这里|能|给|要).{0,8}(?:提示|线索|一点思路)|别告诉我.{0,5}(?:答案|解法)|我想自己(?:写|做|试)|只讲原理|先让我自己|先说思路/.test(text)
      && !/以后|我希望你|我的习惯|我喜欢|一直|每次|我偏好/.test(text)) return
  if (/还没(?:完成|验证|做|验收)|尚未|待(?:办|验收|测试|确认|验证)|下一步|计划|准备开发|接下来|明天要|下周要|打算|目标是|准备做|之后要|todo\b/i.test(text)) return ['project','plan',76]
  if (/验收通过|我(?:已|已经|刚刚|刚才)?.{0,8}(?:亲自|验证过|实测|测试通过|确认通过)|已验证|实测通过|检查通过|已核实|verified\b/i.test(text)) return ['project','verified',89]
  if (/最终|就用|决定|确定|确认|一律|默认(?:值|限制|用|先|是|选|就|为)|方案定|定下来|改用|约定|项目.{0,14}(?:用|是|为|叫)|采用|使用.{0,10}(?:格式|作为)|选定|规定|必须|统一用|定为|decided|chosen/i.test(text)) return ['project','decision',90]
  if (/我.{0,7}(?:正在|目前|最近|已经|之前|刚刚|昨天|现在|手头|在)(?:做|开发|写|用|调试|练|研究|修|弄|搭|测试)|(?:项目|工程|进度|卡在|完成了|跑通了|已完成|已实现|已发布|已上线|进行中|上次做到|实现了|已部署|暂时搁置|暂停开发|还差|遇到的问题|目前进展|started working)/i.test(text)) {
    return ['project','reported',79]
  }
  if (/今天我|我今天|我最近|我明天|我下周|最近我/.test(text)) return ['temporary','fact',48]
  if (/我(?:想|打算|计划|希望|考虑)|有时间想|以后可以/.test(text)) return ['recent','idea',52]
}

function isQuestion(text) {
  if (/^(?:麻烦|请|能不能|帮我|你先|你能|可以|再|你|给我){0,5}(?:找找|找一下|查看|查一下|调用|核对|搜索|回查|回忆|复述|列出|介绍|总结|分析|讲讲|解答|评估|说说|解释|推荐|帮我看看|找出|告诉我|整理一下|谈谈|确认一下|复盘|查找)/i.test(text)) return true
  if (/为何|怎么(?:改|选|做|变|办|样|用|理解)|具体是|是什[么麽]|是哪个|是不是|为什么|什么时候|有(?:什么|没有)办法|你觉得|你知道/.test(text) && !/因为|所以|不是因为/.test(text)) return true
  return /[?？]\s*$|(?:吗|咋办|怎么办|好不好|怎么回事|是什么|怎么样|是不是|如何|什么意思|怎么做|有谁|多少|要不要|有没有|怎么用|为什么|是不是这样)[啊呀呢吧嘛了]*[。！!]?$|^(?:请问|介绍一下|你知道|帮我查|你觉得|我想问|what |who |how |can you |why )/i.test(text)
}

// A narrow evidence boundary for the agent. Never route on an interest,
// product or subject name. Uncertain or mixed turns retain the full tool.
const directLookup=/^(?:(?:麻烦|请|帮我|给我|你|再|能否|能不能|能|可以|一下|回去)\s*)*(?:回忆|回查|查一下|查查|查询|查找|复述|还记得|记不记得|找出|检索|搜一下|找一下|告诉我)(?!并记住)|^(?:look up|recall|remind me|do you remember)\b/i
const asking=/(?:什么|哪(?:个|些|里|儿|种|一|所|门|天|时|次|年|月|方面|条|位|类|款|步|家)|多(?:久|少|长时间)|几(?:个|次|点|天|时|年|月|号|种|分钟|小时)|谁|何时|何处|是否|是不是|吗[？?。]?$|^\s*(?:what|which|when|where|why|how|who|did i|have i|am i|do i|was i)\b)/i
const recallSubject=/(?:我|上[次回周月]|之前|先前|当时|以前|最[后近]|原[话文]|历史|那[次个天]|曾经|记得|项目|进度|记忆|[TM]\d+\b|\bmy\b|\bprevious\b)/i
const responseForm=/^(?:(?:请|只|仅|就|直接|简短|简要|用|给我|附上|附|需要|麻烦|务必|不要|别|无需|不必)\s*)*(?:(?:回答|回复|答|说|写出|输出|给出|列出|附上|引用|告诉我|保留|提供|概括|总结|解释|复述|贴出|原[话文]|逐字|一句话|[0-9一二三四五六七八九十百]+字|[一两]句|展开|多说|猜|编造)|(?:我)?(?:当时|之前|说过的).{0,14}原[话文]|(?:如果|若)?不(?:确定|知道|清楚|记得)(?:就|时|的话|请)|(?:请)?据实)|^(?:just|only|please (?:answer|quote))\b/i
const embedded=/^(?:其实|最近|现在|以前|上次|之前|目前|原来)?我(?:们)?(?:还|也|很|并|一直|已经|也还|以前|最近|刚|仍然)?(?:不(?:知道|清楚|确定|记得|懂|理解|明白)|没(?:搞懂|弄清|想好)|喜欢|讨厌|习惯|在研究|正在|希望|决定|确认|打算|的目标是|想学|想研究)/
const evidenceRequest=/(?:请|你|帮我|顺便|麻烦|也|再|给我|能不能|能否|可以|要|^)(?:记住|记录|补记|保存|记下|更新记忆|改成|更正|删除|忘掉|暂停|停用)|\b(?:remember that|save this|please remember|update my)\b/i

function askingClause(s) {
  if (directLookup.test(s)) return true
  if (embedded.test(s)&&!/[?？]$/.test(s)) return false
  const about=recallSubject.test(s)
  return asking.test(s) && (isQuestion(s)||about) ||
    about && (/[?？]$/.test(s) || /(?:怎么说|怎么变|到哪|是啥|还记得|记不记得|对不对|对吗|对吧|呢[。!！]?$)/.test(s))
}

const clauses=text=>text.split(/(?<=[。！？!?；;])|(?<=\.)\s+(?=[A-Z])|[，,\n]/u).map(x=>x.trim()).filter(Boolean)
export function readOnlyTurn(text) {
  if (!text || text.length>1800 || evidenceRequest.test(text) || explicit(text) || /```/.test(text)) return false
  let asked=false
  if (/^[^。！？!?；;，,\n]+[，,]\s*(?:对不对|是吗|是这样吗|没错吧|对吧|对吗|是不是)[?？。]?$/.test(text.trim())) return true
  for (const part of clauses(text)) {
    if (askingClause(part)) asked=true
    else if (!responseForm.test(part)) return false
  }
  return asked
}

// Reject a cropped question even if its last '?' is missing from the
// model's quote. In mixed turns a complete assertion can still be saved.
export function questionEvidence(text,quote) {
  if (!text || !quote) return false
  if (readOnlyTurn(text)) return true
  let attempts=0
  for (let i=text.indexOf(quote);i!==-1&&attempts++<16;i=text.indexOf(quote,i+1)) {
    const left=text.slice(Math.max(0,i-900),i).split(/[。！？!?；;，,\n]|(?<=\.)\s+/).at(-1)
    const rest=text.slice(i+quote.length,i+quote.length+900)
    const right=/[。！？!?；;，,\n.]$/.test(quote)?'':rest.split(/\.\s+(?=[A-Z])/,1)[0].match(/^[^。！？!?；;，,\n]*[?？]?/)[0]
    const span=(left+quote+right).trim()
    if (!clauses(span).some(x=>askingClause(x)||/[?？]$/.test(x))) return false
    if (right && statementBeforeQuestion(span).includes(quote) && !askingClause(quote)) return false
  }
  return true
}

function statementBeforeQuestion(text) {
  if (/^(?:如果|假[设如]|我是不|我是[谁什么]|你|请|帮我|为什么|怎么|能不能|是否|能否|假装|[“「"'])/.test(text)) return ''
  if (!/^(?:[嗯唔啊哦诶，, ]{0,6}|(?:其实|现在|目前|之前|最近|平时|首先|先说一下|背景是|补充一下)[，, ]?)(?:我|本人|咱们|我的|咱|我们|I\b)/i.test(text)) return ''
  const cut=text.search(/(?:[，,；;：:。]\s*|[，,]?\s*)(?:请问|我想问|你(?:觉得|能|有|可以|会|说|知道|认为|看|帮)|师傅|师父|有没有|有什么|应该怎|可以帮|能不能|能帮|可不可以|能给|能否|可以给|能推荐|要不要|适不适合|怎么办|该怎么|适合[做用]|我该|为什么|我应该|怎么|如何|有什么方法|求推荐|能推荐|what |how |can you )/i)
  const end=cut>=0?cut:Math.max(text.lastIndexOf('，'),text.lastIndexOf(','))
  if (end<3) return ''
  const lead=text.slice(0,end).replace(/[，,：: ]+$/,'')
  if (!lead || isQuestion(lead) || /(?:如果|假如|要是|假设|比如|记得|好像|还是不是|是否|吗|是不是)/.test(lead)) return ''
  return lead
}

export function splitText(text) {
  return text.replace(/```[\s\S]*?(?:```|$)/g, '\n').replace(/^[ \t]*(?:>|#|\||-{3,}|[{}[\]]|assistant\s*[:：]).*$/gim, '')
    .split(/(?<=[。！？!?；;])\s*|\n+|(?<=\.)\s+(?=[A-Z])/u)
    .map(x => x.trim().replace(/^(?:[-*•]|\d+[.)、])\s*/, '')).filter(x => x.length >= 3 && x.length <= 900 && safe(x))
}

export function extract(text, { notes = [], project = '', projects = [], fromAssistant = false } = {}) {
  const found = []
  const source=authored(text).text
  if (!source.trim()) return found
  if (source!==text) { notes=[]; text=source }
  if (privateTurn(text) || banter(text) && splitText(text).length<=1) return found
  const retain = explicit(text)
  const list=retain && /(?:记住|记下|记录下来)(?:以下|下面|这几条|这些|[：:]\s*\n)/.test(text)
  let last = projectOf(text.substring(0, 220), projects) || project
  for (let sentence of splitText(text)) {
    sentence=sentence.replace(acknowledgeOnly,'').replace(/[，,：:\s]+$/,'')
    if (!sentence || /^(?:谢谢|多谢|好[的吧嘞]?|行[吧啊]?|收到|嗯+|哈哈+|了解|明白|以后再说|就这样|ok|thanks)[。！!.]*$/i.test(sentence)) continue
    if (banter(sentence)) continue
    // A person often introduces themselves and asks for help in one breath.
    // Retain the assertion up to the question, including tools and caveats.
    if (isQuestion(sentence)) {
      const lead = statementBeforeQuestion(sentence)
      if (!lead) continue
      sentence = lead
    }
    const isExplicit = explicit(sentence)
    if (/^(?:如果|假如|假设|假装|示例|例如|引用|比如|翻译|[「“"]|你说|他说|她说|助手说|AI说|用户说|用户问|系统说)|(?:假设|如果)我是|(?:示例|例子)[：:]|(?:我|你)(?:要)?扮演/.test(sentence)
      || (/记住(?:这些|以下|这件事|了吗|了没|这个|一下|上面|刚才|了)?[：:。？?]?$/.test(sentence) && sentence.length < 15)
     ) continue
    const named = projectOf(sentence, projects)
    if (named) last = named
    let guess = classify(sentence)
    if (!guess && (isExplicit || list)) guess = [last ? 'project' : 'core','fact',100]
    if (!guess && found.length && /^(?:因为|由于|原因|所以|但是|并且|其中|除了|同时|目前|现在|还没|以便|这样可以|这样就|为的是|主要是|主要考虑|考虑到|之前|后面|后来|当时|也会|还会|还在|并未|并没有|只要|只有|不过)/.test(sentence)) {
      const prev = found.at(-1)
      if (prev.text.length + sentence.length <= 700) prev.text += sentence
      continue
    }
    if (!guess) continue
    let [kind,state,score] = guess
    if (personalSlot(slotOf(sentence)) && ['correction','preference'].includes(state)) kind='core'
    if (state === 'correction' && !last && /叫我|称呼|我(?:现在|已经|其实|不是)|回答|回复|我的|我改|我不再/.test(sentence)) kind = 'core'
    if (isExplicit) score = 100
    if (fromAssistant) {
      if (kind !== 'project' || !/已完成|已验证|已生成|已测试|测试通过|测试失败|已实现|验证失败|运行失败|未通过/.test(sentence)) continue
      state = 'reported'
      score = 72
    }
    const value = sentence.replace(/^(?:(?:请|帮我|请帮我|务必|一定要|永久|一直|始终)*)(?:记住|记下|记一下|记录下来)[，,：:\s]*/, '').trim()
    if (value.length < 2) continue
    found.push({ kind, state, score, text: value, project: kind === 'project' || named ? last : '',
      explicit: isExplicit, permanent: isExplicit && /永远|永久|一直记住|始终记住/.test(sentence),
      speaker: fromAssistant ? 'assistant' : 'user' })
    if (found.length >= 20) break
  }
  if (banter(text)) return found
  for (const note of notes.slice(0,12)) {
    const value = typeof note === 'string' ? note : note.text
    if (!value?.trim() || !safe(value) || found.some(x => normalized(x.text) === normalized(value))) continue
    found.push({ text: value.trim().slice(0,900), project: note.project || last, kind: note.kind || (last ? 'project' : 'recent'),
      state: 'note', score: retain ? 100 : 80, explicit: retain, speaker: 'note' })
  }
  return found
}

// Direct statements of intent override heuristic thresholds. Forgetting is targeted;
// ambiguous references never cause a bulk deletion.
export function forgetIntent(text) {
  if (banter(text) || /[\n\r]|[?？]/.test(text)) return ''
  const trimmed=text.trim().replace(/^(?:请你|请帮我|请|帮我|麻烦你|以后|永远|麻烦|务必){1,5}/,'')
  const match = trimmed.match(/^(?:忘掉|忘记|删除记忆|撤销记忆|清除记忆|别再提起?|不要再提起?|forget\b)[了下：:,，\s]*(.{2,160}?)\s*[。！!]?$/i)
    ?? trimmed.match(/^把(.{2,160}?)(?:这件事|这条记忆)?(?:忘了|忘掉|忘记|删掉|从记忆里删除)[吧了。！!]*$/)
  if (!match || /[?？]|所有|全部|一切|^了|^吗|怎么|是不是|了吗|的密码/.test(match[1])) return ''
  return match[1].trim().replace(/(?:这件事|这条记忆)$/,'')
}

const FILLER=new Set([
  '我是 是做 么的 做什 知道 应该 以前 记住 喜欢 我的 我想 我们 一下 告诉 为什 什么 这个 那个 最近 已经 的话 今天 提供 当时 项目 决定',
  '关于 需要 可以 用的 的是 后来 还有 具体 一些 怎样 问题 能够 学习 之前 这里 一个 个人 上次 帮我 我看 看看 看一 想知 想了 了解 多少',
  '的有 给我 么推 推荐 有什 的事 的东 东西 么样 说一 点东 我一 有没 的问 了吗 是多 能帮 想要 我问 要怎 道一',
  'the are was did this how that why your you for and with',
].join(' ').split(' '))
export function contentTerms(text) {
  return terms(text).filter(x=>!FILLER.has(x))
}
