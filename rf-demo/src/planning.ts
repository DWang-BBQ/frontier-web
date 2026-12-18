import type { Tool } from './runs.ts'

export interface Draft { kind:Tool; taps?:number }

// A follow-up may explicitly refer to the preceding work item. Keep the full
// resolved request so a hand-off to Workflow shows the same ticket and inputs.
export function resolveIntent(text:string, previous = '') {
  const explicit = text.match(/(?:REQ|ISS)-\d+/i)?.[0]
  const follows = /^(?:请|帮我)?(?:再|接着|继续|然后|同一|这[个张条]|改成|换成)/.test(text)
  const inherited = follows ? previous.match(/(?:REQ|ISS)-\d+/i)?.[0] : ''
  const ticket = (explicit || inherited || '').toUpperCase()
  const intent = inherited && !explicit ? ticket + ' ' + text : text
  return { ticket, intent }
}

// Local intent matching only. Each suggestion must be opened and confirmed.
export function suggest(text:string):Draft[] {
  const drafts:Draft[] = []
  const add = (kind:Tool) => drafts.push({kind})
  if (/graphify|代码架构|依赖图|调用关系/i.test(text)) add('graphify')
  if (/sdd|详设|需求开发/i.test(text)) add('sdd')
  if (/\breview\b|代码审查|代码评审|审查代码/i.test(text)) add('review')
  if (/\bdt\b|门禁/i.test(text)) add('dt')
  if (/\b(?:fir|iir|fvtool|cfr)\b|滤波|仿真|抽头/i.test(text)) {
    const taps = text.match(/(?:\d+\s*(?:和|与|、|及|,|，|\/|vs\.?|and)\s*)?\d+\s*(?:(?:个)?抽头|[- ]?taps?\b)/i)
    if (taps) {
      for (const value of new Set(taps[0].match(/\d+/g))) drafts.push({kind:'fir',taps:Number(value)})
    } else add('fir')
  }
  if (/\bcp\b|lmba|双路输入|幅相|幅度.{0,3}相位/i.test(text)) add('cp')
  if (/\bpa\b|功放|邻道|ACLR|DPD\s*异常/i.test(text)) add('pa')
  const logs = /日志|\blogs?\b/i.test(text)
  if (/上板|单板|射频\s*UT|BBIT|\/ut\b/i.test(text) && !/不.{0,2}上板|无需.{0,2}板|仅仿真/.test(text) &&
      (!logs || /再|然后|并|之后/.test(text))) add('board')
  if (logs) add('logs')
  return drafts
}
