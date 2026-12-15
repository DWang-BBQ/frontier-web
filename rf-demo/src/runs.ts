import { baseFir, type FirInput } from './fir.ts'

export const workflows = {
  sdd: 'SDD 开发',
  fir: 'DPD / CFR 仿真',
  pa: 'PA 曲线分析',
  cp: 'CP 分析',
  review: 'Review',
  dt: 'DT 门禁',
  graphify: 'Graphify',
  board: '射频 UT',
  logs: '日志分析',
  skill: '运行 Skill',
}
export type Flow = keyof typeof workflows
export type Tool = Exclude<Flow, 'skill'>
export const toolGroups = [
  ['射频算法', ['fir', 'pa', 'cp']],
  ['代码开发', ['sdd', 'review', 'dt', 'graphify']],
  ['BBIT', ['board', 'logs']],
] as const satisfies ReadonlyArray<readonly [string, readonly Tool[]]>
export const tools = toolGroups.flatMap(([, keys]) => [...keys])
export const environments = { local: '本机', linux: 'Linux 调试' }
export type Env = keyof typeof environments
export type Step = { name: string; agent: string; output: string; approval?: string }

export const plans: Record<Flow, Step[]> = {
  sdd: [
    { name: '拆解需求与验收项', agent: 'Spec Agent', output: '需求规格.md' },
    { name: '编写详设与测试计划', agent: 'Design Agent', output: '详细设计.md', approval: '确认详细设计' },
    { name: '生成代码变更', agent: 'Code Agent', output: '变更摘要.md' },
    { name: 'Review 代码审查', agent: 'Review Agent', output: '审查报告.md' },
    { name: 'DT 门禁与回归测试', agent: 'DT Runner', output: '回归报告.md', approval: '确认发布推送' },
    { name: '模拟发布与推送', agent: 'Release Agent', output: '发布回执.md' },
  ],
  fir: [
    { name: '校验采样率与截止频率', agent: 'Spec Agent', output: '参数快照.json' },
    { name: '生成 FIR 系数', agent: 'FIR Designer', output: '浮点系数.json' },
    { name: '定点量化与误差检查', agent: 'Quantizer', output: '定点系数.json' },
    { name: '对比频率响应', agent: 'RF Analyst', output: '频响数据.json' },
  ],
  pa: [
    { name: '检查数据与采集条件', agent: 'Data Agent', output: '数据摘要.md' },
    { name: '对比优化前后曲线', agent: 'PA Analyst', output: '曲线对比.md' },
    { name: '整理假设与复测建议', agent: 'DPD Agent', output: '异常定位.md' },
  ],
  cp: [
    { name: '对齐 LMBA 两路输入', agent: 'Data Agent', output: '双路输入.md' },
    { name: '计算幅差与相差', agent: 'CP Analyst', output: '幅相明细.md' },
    { name: '汇总扫功率范围内的幅相关系', agent: 'CP Analyst', output: 'CP 分析.md' },
  ],
  review: [
    { name: '提取变更范围', agent: 'Diff Agent', output: '变更范围.md' },
    { name: '执行代码审查', agent: 'Review Agent', output: '审查证据.md' },
    { name: '汇总审查意见', agent: 'Review Agent', output: '审查报告.md' },
  ],
  dt: [
    { name: '确认版本与用例范围', agent: 'Build Agent', output: '测试范围.md' },
    { name: '运行 DT 用例', agent: 'DT Runner', output: 'DT 结果.md' },
    { name: '汇总门禁结果', agent: 'Gate Agent', output: '门禁报告.md' },
  ],
  graphify: [
    { name: '读取模块与文件索引', agent: 'Graphify', output: '模块索引.md' },
    { name: '整理依赖关系', agent: 'Graphify', output: '依赖关系.md' },
    { name: '汇总上下游模块', agent: 'Graphify', output: '架构摘要.md' },
  ],
  board: [
    { name: '确认板号、固件与用例', agent: 'Lab Agent', output: '板卡配置.md', approval: '确认射频 UT' },
    { name: '加载固件与系数', agent: 'Board Runner', output: '加载记录.md' },
    { name: '运行射频 UT 并采集指标', agent: 'RF Bench', output: '采集摘要.md' },
    { name: '核对用例结果', agent: 'RF Analyst', output: '射频 UT 报告.md' },
  ],
  logs: [
    { name: '读取运行日志', agent: 'Log Reader', output: '日志来源.md' },
    { name: '筛选事件与上下文', agent: 'Log Analyst', output: '事件明细.md' },
    { name: '汇总异常线索', agent: 'Log Analyst', output: '日志分析.md' },
  ],
  skill: [
    { name: '准备任务上下文', agent: 'Coordinator', output: '上下文.md' },
    { name: '执行 Skill 规则', agent: 'Skill Runner', output: '运行摘要.md' },
  ],
}

export interface Launch {
  kind: Flow
  title: string
  env: Env
  taskId: string
  input: string
  fir?: FirInput
  dataset?: string
  skillId?: string
  retryOf?: string
  scenario?: 'normal' | 'error'
  // Keep the exact inputs of interactive analysis pages when re-opening a run.
  analysis?: { selection: string; reference?: 'A' | 'B'; level?: string; query?: string; events?: Run['events'] }
}
export type Phase = 'running' | 'waiting' | 'done' | 'cancelled' | 'failed' | 'rejected'
export interface Run extends Launch {
  planVersion?: number
  id: string
  phase: Phase
  step: number // number of completed steps
  since: number
  duration: number
  events: { at: number; message: string }[]
  issueId?: string
}

// The original prototype stored step indices. Old runs must continue to point
// at their own outputs even after the tools are split.
const originalPlans: Partial<Record<Flow, Step[]>> = {
  review: [...plans.review.slice(0, 2), ...plans.dt.slice(1)],
  sdd: [...plans.sdd.slice(0, 3),
    { name: '审查代码与执行 DT', agent: 'Review Agent', output: '门禁报告.md' },
    { name: '构建与回归测试', agent: 'Test Agent', output: '回归报告.md', approval: '确认发布推送' },
    plans.sdd[5]],
  board: [
    { name: '确认板号与固件', agent: 'Lab Agent', output: '板卡配置.md', approval: '确认单板验证' },
    plans.board[1], { ...plans.board[2], name: '采集射频指标' },
    { name: '核对验收条目', agent: 'RF Analyst', output: '单板验证报告.md' },
  ],
}
export function planFor(run: Run) {
  return (!run.planVersion && originalPlans[run.kind]) || plans[run.kind]
}

export function verdict(r: Run) {
  if (r.taskId === 'ISS-048') {
    if (r.kind === 'review' && r.step >= planFor(r).length) return 'HIGH · 缺少超时处理，审查未通过'
    if (r.kind === 'dt' && r.step >= plans.dt.length) return 'DT 未通过 · WAIT_HW_FREEZE 超时用例失败'
    if (r.kind === 'sdd' && r.step >= 4) return 'HIGH · 缺少超时处理，交付暂停'
  }
  if (r.kind === 'board' && r.taskId === 'REQ-012' && r.step >= 4)
    return '右邻道 ACLR 超标 0.2 dB'
  return ''
}

export function stateLabel(r: Run) {
  if (verdict(r)) return '未通过'
  return { running: '运行中', waiting: '待确认', done: '已完成', failed: '执行失败', rejected: '已退回', cancelled: '已取消' }[r.phase]
}

// Keep the failed attempt in history but surface only the follow-up in the inbox.
export function pendingRuns(runs: Run[]) {
  const retried = new Set(runs.filter(r => r.phase !== 'cancelled' && r.phase !== 'rejected').map(r => r.retryOf))
  return runs.filter(r => r.phase === 'waiting' ||
    (!r.issueId && !retried.has(r.id) && (r.phase === 'failed' || !!verdict(r))))
}

export function createRun(id: string, input: Launch, now: number, duration = 2800): Run {
  return { ...input, id, planVersion: 2, phase: 'running', step: 0, since: now, duration,
    events: [{ at: now, message: `${environments[input.env]} · 模拟任务已启动${input.retryOf ? '，源自 ' + input.retryOf : ''}` }] }
}

function log(r: Run, at: number, message: string, phase: Phase): Run {
  return { ...r, phase, since: at, events: [...r.events, { at, message }] }
}

// Advance at step boundaries only. Inactive tabs catch up, but never cross a human decision.
export function advance(run: Run, now: number) {
  let r = run
  while (r.phase === 'running' && now >= r.since + r.duration) {
    const at = r.since + r.duration
    const plan = planFor(r)
    const item = plan[r.step]
    if (r.scenario === 'error' && r.step === 1) {
      return log(r, at, `${item.agent} · 模拟连接超时，请检查环境后重试`, 'failed')
    }
    r = log({ ...r, step: r.step + 1 }, at, `${item.agent} · ${item.output} 已生成`, 'running')
    const stop = verdict(r)
    if (stop) return log(r, at, stop, 'done')
    if (item.approval) return log(r, at, `等待工程师${item.approval}`, 'waiting')
    if (r.step === plan.length) return log(r, at, '已归档模拟产物', 'done')
  }
  return r
}

export type Action = 'approve' | 'reject' | 'cancel'
export function decide(input: Run, action: Action, now: number) {
  const r = advance(input, now)
  if (action === 'cancel' && (r.phase === 'running' || r.phase === 'waiting')) return log(r, now, '工程师取消运行', 'cancelled')
  if (r.phase !== 'waiting') return r
  if (action === 'approve') return log(r, now, `工程师已批准 · ${planFor(r)[r.step - 1].approval}`, 'running')
  return log(r, now, '工程师已退回，请调整输入后重新发起', 'rejected')
}

export function progress(r: Run, now: number) {
  const partial = r.phase === 'running' ? Math.min(0.99, Math.max(0, (now - r.since) / r.duration)) : 0
  return Math.floor((r.step + partial) / planFor(r).length * 100)
}

export function seedRuns(now: number): Run[] {
  const seed = (num: number, input: Partial<Launch> & Pick<Launch, 'title' | 'kind' | 'taskId'>, seconds: number, duration: number) =>
    advance(createRun('RUN-' + num, { env: 'local', input: '按关联工单的验收目标执行', ...input }, now - seconds * 1000, duration), now)
  return [
    seed(128, { kind: 'fir', title: '100 MHz 宽带 FIR 系数生成', taskId: 'REQ-012', fir: baseFir, input: '63 taps · Hamming · Q1.15' }, 157, 65000),
    seed(127, { kind: 'pa', title: '高温突发 ACLR 漂移定位', taskId: 'ISS-045', dataset: 'pa-case-2', env: 'linux', input: '85 °C · 前 2 ms 突发信号' }, 178, 145000),
    seed(126, { kind: 'sdd', title: '双载波 CFR + DPD 联合优化', taskId: 'REQ-019', input: '双载波 200 MHz · 目标 PAPR ≤ 7.8 dB' }, 900, 2800),
    seed(125, { kind: 'review', title: 'DPD 状态机死锁修复审查', taskId: 'ISS-048', env: 'linux', input: 'fix/dpd-timeout → main' }, 1800, 2800),
    seed(124, { kind: 'board', title: 'GaN PA 常温射频 UT', taskId: 'REQ-012', input: 'RF-01 · B17 · 25 °C · 射频指标', dataset: 'pa-case-1' }, 3000, 2800),
  ].map(r => r.kind === 'board' ? advance(decide(r, 'approve', r.since + 20000), now) : r)
}
