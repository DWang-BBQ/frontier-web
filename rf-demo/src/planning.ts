import type { Tool } from './runs.ts'

export interface Draft { kind:Tool; taps?:number }

// Local intent matching only. Each suggestion must be opened and confirmed.
export function suggest(text:string):Draft[] {
  const drafts:Draft[] = []
  const add = (kind:Tool) => drafts.push({kind})
  if (/graphify|代码架构|依赖图|调用关系/i.test(text)) add('graphify')
  if (/sdd|详设|需求开发/i.test(text)) add('sdd')
  if (/review|代码审查|代码评审/i.test(text)) add('review')
  if (/dt|门禁/i.test(text)) add('dt')
  if (/fir|cfr|滤波|仿真|抽头/i.test(text)) {
    const taps = text.match(/(?:\d+\s*(?:和|与|、|及|,|，)\s*)?\d+\s*(?:个)?抽头/i)
    if (taps) {
      for (const value of new Set(taps[0].match(/\d+/g))) drafts.push({kind:'fir',taps:Number(value)})
    } else add('fir')
  }
  if (/cp|lmba|双路输入|幅相|幅度.{0,3}相位/i.test(text)) add('cp')
  if (/PA|功放|邻道|ACLR|DPD\s*异常/i.test(text)) add('pa')
  const logs = /日志|logs?/i.test(text)
  if (/上板|单板|射频\s*UT|BBIT/i.test(text) && !/不.{0,2}上板|无需.{0,2}板|仅仿真/.test(text) &&
      (!logs || /再|然后|并|之后/.test(text))) add('board')
  if (logs) add('logs')
  return drafts
}
