export type Backend = 'codeagent' | 'codex'
export const agents = { codeagent:'CodeAgent', codex:'Codex' }
export const states = { running:'检视中', completed:'已完成', partial:'部分完成', failed:'执行失败', cancelled:'已取消' }
export const decisions = {pending:'待确认', accepted:'已采纳', dismissed:'误报'}
export type Mode = 'ask' | 'plan'
export interface Turn {issue:string; mode:Mode; question:string; answer:string; hasDiff:boolean}
export interface Decision {issue:string; value:keyof typeof decisions; note:string}
export type Action = Turn | Decision

export interface Review {
  host?:string
  id:string; project:string; iid:number; title:string; backend:Backend; active?:Backend
  base:string; head:string; task?:string; status:keyof typeof states; profile:string
  recommendation?:'APPROVE'|'NEEDS_REVIEW'|'REJECT'|'INCOMPLETE'
  started:number; ended?:number; issueCount:number; behaviorCount:number
  files:string[]; logs:string[]; stage?:string; error?:string; stale?:boolean
}
export interface Snapshot {
  agents:Backend[]; codehub:boolean; host:string; projects:Record<string,string>; runs:Review[]
}
export interface Finding {
  id:string; severity:string; reason:string; suggestion:string; pending?:boolean
  verdict?:string; confidence?:number|null; suppressed?:boolean
  file:string; line?:number; side?:string; quote:string; proof:string; binding:string; behaviors:string[]
  diff?:string[]
}
export interface Behavior {id:string; scenario?:string; title:string; before:string; after:string; delta:string}
export interface Report {
  summary:string; issues:Finding[]; behaviors:Behavior[]; actions:Action[]
  riskLevel?:string; riskScore?:number|null; fallbackTriggered?:boolean
  coverage?:{
    checks?:[number,number]; required?:[number,number]; missing?:string[]; suggested?:number; cited?:number
  }|null
}

export function recommendation(run:Review) {
  if (run.status==='partial') return '检视不完整，需人工复核'
  if (run.status!=='completed') return ''
  if (run.stale) return '版本已变化或无法核实，请重新检视'
  switch(run.recommendation) {
    case 'APPROVE': return '建议通过'
    case 'REJECT': return '建议暂缓合入'
    case 'NEEDS_REVIEW': return '建议人工复核'
    default: return '结论不完整'
  }
}
export function parseMR(raw:string) {
  const m = /^https:\/\/([a-z0-9.-]+(?::\d+)?)\/([a-z0-9_][\w.-]*(?:\/[a-z0-9_][\w.-]*)+)\/(?:-\/)?merge_requests\/([1-9]\d{0,9})(?:\/diffs)?\/?(?:[?#]\S*)?$/i.exec(raw.trim())
  return m ? {host:m[1],project:m[2],iid:Number(m[3])} : null
}

export function lastDecision(actions:Action[], issue:string) {
  return actions.findLast((a):a is Decision => a.issue===issue && 'value' in a)
}

export function history(actions:Action[], issue:string) {
  return actions.filter((a):a is Turn=>a.issue===issue && 'answer' in a)
}

export const sample:Review = {
  id:'example',project:'RF-Lab/DPD',iid:331,title:'优化 DPD 系数更新与回退逻辑',backend:'codeagent',
  base:'2d38f1a',head:'8bf42ea',profile:'taihang_rf',status:'completed',recommendation:'NEEDS_REVIEW',
  started:0,issueCount:2,behaviorCount:3,files:[],logs:[],
}
export const sampleReport:Report = {
  summary:'优先确认新系数校验失败后，下一帧会使用哪组系数。',
  issues:[
    {id:'ISS-001',severity:'major',file:'src/dpd/coeff_update.c',line:128,binding:'exact',
      reason:'校验失败后仍可能启用新系数',suggestion:'校验通过后再切换活动缓冲区，失败时保留上一次有效系数。',
      quote:'active = next;\nif (!validate(next)) return ERR_COEFF;',
      diff:['-if (!validate(next)) return ERR_COEFF;', ' active = next;', '+if (!validate(next)) return ERR_COEFF;'],
      proof:'update_coeff → 切换 active → validate 返回 false → 提前返回',behaviors:['BHV-001']},
    {id:'ISS-002',severity:'minor',file:'src/dpd/cache.c',line:74,binding:'exact',pending:true,
      reason:'缓存刚好到期时，回退路径可能读到旧值',suggestion:'核对到期时刻的约定，并统一缓存读取与失效判断。',
      quote:'if (age <= ttl) return cached;',proof:'read_cache → age == ttl → 返回缓存值',behaviors:['BHV-002'],
      diff:['-if (age < ttl) return cached;', '+if (age <= ttl) return cached;']},
  ],
  behaviors:[
    {id:'BHV-001',title:'新系数校验失败',before:'保持上一组有效系数，返回错误。',after:'先切换到新系数，再返回同一错误。',
      delta:'错误码不变，下一帧可能使用未通过校验的系数。'},
    {id:'BHV-002',title:'缓存存活时间到达上限',before:'age 等于 ttl 时重新计算。',after:'age 等于 ttl 时仍复用缓存。',
      delta:'缓存命中范围多了一个边界点。'},
    {id:'BHV-003',title:'新系数校验通过',before:'每帧重新计算并写入。',after:'相同输入可复用已验证的结果。',
      delta:'重复输入减少一次计算，输出系数预期一致。'},
  ],
  actions:[],
}

// Curated examples only. Never send offline questions to a CLI.
export function exampleAnswer(issue:Finding, mode:Mode, question:string) {
  const b = sampleReport.behaviors.find(row=>issue.behaviors.includes(row.id))!
  const first = issue.id==='ISS-001'
  const test = first ? '先加载有效系数 A，再提交校验失败的 B。检查错误码，同时读取下一帧实际使用的系数组。'
    : '分别构造 age 为 ttl−1、ttl 和 ttl+1 的输入，记录回退结果和实际重算次数。'
  const expected = first ? '失败时仍使用 A，成功时只切换一次。' : '若有效期不含终点，只有第一个输入应命中缓存。'
  if (mode==='plan') return [
    '最小修改方案', '1. 在 '+issue.file+' 中，'+issue.suggestion,
    '2. '+(first?'确认校验函数不依赖活动指针，保留现有错误码。':'和调用方确认 ttl 的单位，以及有效区间是否包含终点。'),
    '修复后预期\n'+expected, 'UT 验证\n'+test,
  ].join('\n\n')
  if (/UT|用例|测试|验证/i.test(question)) return test+'\n\n'+expected
  if (/误报|调用链|证据/.test(question)) return issue.proof+'\n\n'+(first?
    '如果调用方在下一帧开始前保证恢复旧指针，实际输出可能不受影响。还需要检查所有失败返回路径和帧切换时序。':
    '如果缓存约定包含到期时刻，这条意见可能是误报。需要检查接口文档与失效任务的比较条件。')
  return b.title+'时，'+b.delta+'\n\n修改前\n'+b.before+'\n\n当前 MR\n'+b.after+'\n\n'+issue.file+' · L'+issue.line+'\n'+issue.proof
}
