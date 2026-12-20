import { linkedWorkLabel, type WorkbenchTask } from '../data.ts'

export type DtSuite = 'full' | 'impact' | 'concurrency' | 'chip_diff'
export type DtChipTarget = 'all' | '8211' | '6229'
export type DtVerdict = 'PASS' | 'BLOCK' | 'ERROR'
export type DtCaseStatus = 'failed' | 'passed' | 'skipped'
export type DtCaseKind = 'normal' | 'abnormal' | 'boundary' | 'concurrency' | 'chip_diff'

export const SUITE_LABELS: Record<DtSuite, string> = {
  full: '全量 DT 回归',
  impact: '变更影响面增量',
  concurrency: '并发与状态机专项',
  chip_diff: '芯片差异回归（8211 / 6229）',
}

export const CHIP_TARGETS: Record<DtChipTarget, { label: string; chips: string[] }> = {
  all: { label: '8211 / 6229 双芯片', chips: ['8211', '6229'] },
  '8211': { label: '仅 8211', chips: ['8211'] },
  '6229': { label: '仅 6229', chips: ['6229'] },
}

export const KIND_LABELS: Record<DtCaseKind, string> = {
  normal: '正常',
  abnormal: '异常',
  boundary: '边界',
  concurrency: '并发',
  chip_diff: '芯片差异',
}

export const STATUS_LABELS: Record<DtCaseStatus, string> = {
  failed: '失败',
  passed: '通过',
  skipped: '跳过',
}

export const VERDICT_LABELS: Record<DtVerdict, string> = {
  PASS: '门禁通过',
  BLOCK: '门禁阻断',
  ERROR: '执行异常',
}

export interface DtSuiteSummary {
  id: string
  label: string
  module: string
  chips: string[]
  passed: number
  failed: number
  skipped: number
  duration_ms: number
}

export interface DtCaseResult {
  id: string
  title: string
  suite: string
  kind: DtCaseKind
  status: DtCaseStatus
  duration_ms: number
  file: string
  line: number
  ac_ids: string[]
  cp_ids: string[]
  chip: string
  precondition: string
  trigger: string
  expected: string
  actual: string
  observation: string
  comparison?: {
    expected: { state: string; description: string }
    actual: { state: string; description: string }
  }
  log_excerpt?: string
}

export interface DtGateRule {
  id: string
  label: string
  actual: string
  threshold: string
  passed: boolean | null
  blocking: boolean
  note: string
}

export interface DtFileCoverage {
  file: string
  lines_hit: number
  lines_total: number
  branches_hit: number
  branches_total: number
  threshold_branch: number
  missing_branches: string[]
}

export interface DtLogEntry {
  time: string
  level: 'INFO' | 'WARN' | 'ERROR'
  stage: string
  message: string
}

export interface DtGateReport {
  id: string
  task_id: string
  project: string
  title: string
  branch: string
  commit_sha: string
  exit_code?: number
  workspace_dirty?: boolean
  suite: DtSuite
  verdict: DtVerdict
  summary: string
  started: number
  duration_ms: number
  chips: string[]
  suites: DtSuiteSummary[]
  rules: DtGateRule[]
  cases: DtCaseResult[]
  coverage: DtFileCoverage[]
  logs: DtLogEntry[]
}

export function evaluateGate(
  cases: DtCaseResult[],
  coverage: DtFileCoverage[],
  rules: DtGateRule[],
  suites: DtSuiteSummary[] = [],
) {
  const passed = suites.length ? suites.reduce((acc, s) => acc + s.passed, 0) : cases.filter(c => c.status === 'passed').length
  const failed = suites.length
    ? Math.max(suites.reduce((acc, s) => acc + s.failed, 0), cases.filter(c => c.status === 'failed').length)
    : cases.filter(c => c.status === 'failed').length
  const skipped = suites.length ? suites.reduce((acc, s) => acc + s.skipped, 0) : cases.filter(c => c.status === 'skipped').length
  const total = passed + failed + skipped

  const linesHit = coverage.reduce((acc, f) => acc + f.lines_hit, 0)
  const linesTotal = coverage.reduce((acc, f) => acc + f.lines_total, 0)
  const branchesHit = coverage.reduce((acc, f) => acc + f.branches_hit, 0)
  const branchesTotal = coverage.reduce((acc, f) => acc + f.branches_total, 0)
  const linePct = linesTotal ? +((linesHit / linesTotal) * 100).toFixed(1) : 0
  const branchPct = branchesTotal ? +((branchesHit / branchesTotal) * 100).toFixed(1) : 0

  const blockingReasons: string[] = []
  if (passed + failed === 0) blockingReasons.push('未执行任何 DT 用例，无法放行')
  if (failed > 0) blockingReasons.push(`${failed} 条 DT 用例失败`)
  // R1 summarizes failed cases. Keep the rule in the audit table, not in the count twice.
  const blockingRules = rules.filter(r => r.blocking && !r.passed && !(r.id === 'R1' && (failed > 0 || !passed)))
  for (const r of blockingRules) {
    blockingReasons.push(`${r.label}未达标（${r.actual}，门限 ${r.threshold}）`)
  }
  const verdict: DtVerdict = blockingReasons.length > 0 ? 'BLOCK' : 'PASS'
  return { passed, failed, skipped, total, linePct, branchPct, blockingReasons, blockingRules, verdict }
}

export function reproCommand(report: DtGateReport, item: DtCaseResult) {
  if (item.chip === 'remote-linux') {
    if (item.id === 'RemoteExecution.AbnormalExit' || !/^[\w./]+$/.test(item.id)) return ''
    return `(cd Test/dt/build && ./deplibs/taihang_test --gtest_filter=${item.id})`
  }
  const chip = item.chip.includes('6229') && !item.chip.includes('8211') ? '6229' : '8211'
  return `dt-runner --branch ${report.branch} --chip ${chip} --case ${item.id} --verbose`
}

export function caseLocation(item: DtCaseResult) {
  if (!item.file) return ''
  return item.line > 0 ? item.file + ':' + item.line : item.file
}

export function ruleOutcome(rule: DtGateRule) {
  if (rule.actual === '未采集' || rule.passed === null) return '未评估'
  return rule.passed ? '通过' : rule.blocking ? '阻断' : '告警'
}

export function isLegacyPass(report: DtGateReport) {
  return report.verdict === 'PASS' && report.chips.includes('remote-linux') && report.exit_code == null
}

export function dtRevision(report: DtGateReport) {
  const sha = report.commit_sha.slice(0, 8)
  return report.branch.toLowerCase() === report.commit_sha ? sha : `${report.branch} @ ${sha}`
}

export function renderDtMarkdown(report: DtGateReport): string {
  const stats = evaluateGate(report.cases, report.coverage, report.rules, report.suites)
  const lines = [
    `# DT 门禁报告 · ${report.title}`,
    '',
    isLegacyPass(report) ? '- 结论：**旧版报告未核验退出码，请重新执行。**'
      : `- 结论：**${VERDICT_LABELS[report.verdict]}（${report.verdict}）** — ${report.summary}`,
    `- 项目：\`${report.project}\` ｜ 版本：\`${dtRevision(report)}\` ｜ ${linkedWorkLabel(report.task_id)}`,
    `- 套件：${SUITE_LABELS[report.suite]} ｜ 覆盖芯片：${report.chips.join(' / ')} ｜ 耗时：${(report.duration_ms / 1000).toFixed(1)}s`,
    `- 用例汇总：通过 ${stats.passed} / 失败 ${stats.failed} / 跳过 ${stats.skipped}（共 ${stats.total} 条）`,
    report.coverage.length ? `- 增量覆盖率：行覆盖 ${stats.linePct}% ｜ 分支覆盖 ${stats.branchPct}%` : '- 增量覆盖率：未采集',
    '',
    '## 1. 门禁规则核对',
    '',
    '| 门禁项 | 实测 | 门限 | 判定 | 说明 |',
    '| --- | --- | --- | --- | --- |',
    ...report.rules.map(r => `| ${r.label} | ${r.actual} | ${r.threshold} | ${ruleOutcome(r)} | ${r.note} |`),
    '',
  ]

  const failedCases = report.cases.filter(c => c.status === 'failed')
  if (failedCases.length) {
    lines.push('## 2. 失败阻断明细', '')
    for (const c of failedCases) {
      lines.push(
        `### ${c.id} · ${c.title}`,
        `- 位置：\`${caseLocation(c) || '未提供'}\` ｜ 芯片：${c.chip}`,
        ...(reproCommand(report, c) ? [`- 复现：\`${reproCommand(report, c)}\``] : []),
        `- 触发：${c.trigger}`,
        `- 预期行为：${c.expected}`,
        `- 实际结果：${c.actual}`,
        ...(c.log_excerpt ? ['', '```text', c.log_excerpt, '```'] : []),
        '',
      )
    }
  }

  lines.push('## 3. 套件执行汇总', '', '| 套件 | 归属模块 | 芯片 | 通过 | 失败 | 跳过 | 耗时 |', '| --- | --- | --- | --- | --- | --- | --- |')
  for (const s of report.suites) {
    lines.push(`| \`${s.id}\` · ${s.label} | ${s.module} | ${s.chips.join(' / ')} | ${s.passed} | ${s.failed} | ${s.skipped} | ${(s.duration_ms / 1000).toFixed(2)}s |`)
  }

  lines.push('', '## 4. 增量覆盖率明细', '')
  if (!report.coverage.length) return [...lines, '未采集。', ''].join('\n')
  lines.push('| 文件 | 行覆盖 | 分支覆盖 | 缺失分支 |', '| --- | --- | --- | --- |')
  for (const f of report.coverage) {
    const lp = f.lines_total ? ((f.lines_hit / f.lines_total) * 100).toFixed(1) + '%' : '—'
    const bp = f.branches_total ? ((f.branches_hit / f.branches_total) * 100).toFixed(1) + '%' : '—'
    lines.push(`| \`${f.file}\` | ${f.lines_hit}/${f.lines_total} (${lp}) | ${f.branches_hit}/${f.branches_total} (${bp}) | ${f.missing_branches.join('；') || '无'} |`)
  }
  return lines.join('\n') + '\n'
}

const blockedSuites: DtSuiteSummary[] = [
  { id: 'fsm_overdrive', label: 'DPD 状态机与过载保护', module: 'src/fsm/dpd_fsm.c', chips: ['8211', '6229'], passed: 17, failed: 1, skipped: 0, duration_ms: 4820 },
  { id: 'pimc_ipc', label: 'PIMC 节能退出与 IPC 冲突', module: 'src/fm/pimc/pimc_exit.c', chips: ['8211'], passed: 24, failed: 0, skipped: 0, duration_ms: 3640 },
  { id: 'dpd_lut', label: 'LUT 双缓冲乒乓切换', module: 'src/dpd/dpd_lut_update.c', chips: ['8211', '6229'], passed: 16, failed: 0, skipped: 0, duration_ms: 2180 },
  { id: 'chip_compat', label: '6229 平台回归兼容', module: 'src/fm/pimc/pimc_exit.c', chips: ['6229'], passed: 12, failed: 0, skipped: 0, duration_ms: 1950 },
  { id: 'thermal_comp', label: '高温热记忆突发补偿', module: 'src/dpd/thermal_comp.c', chips: ['8211'], passed: 0, failed: 0, skipped: 2, duration_ms: 0 },
]

// Highlight only failed, skipped, and key representative cases per suite rather than dumping every passed test.
const keyCases: DtCaseResult[] = [
  {
    id: 'DT-004', title: '等待硬件冻结超时后，状态机未进入安全旁路', suite: 'fsm_overdrive',
    kind: 'abnormal', status: 'failed', duration_ms: 512, file: 'src/fsm/dpd_fsm.c', line: 210,
    ac_ids: ['AC-002'], cp_ids: ['CP-001'], chip: '8211',
    precondition: 'CHIP_8211；DPD 状态机处于 STATE_WAIT_HW_FREEZE；打桩屏蔽 EV_HW_FROZEN 中断。',
    trigger: '推进系统节拍 5 ms 触发 EV_TIMEOUT 事件，调用 fsm_transition(EV_TIMEOUT)。',
    expected: '状态机安全迁移至 STATE_FALLBACK_BYPASS，调用 trigger_safe_fallback() 并在 5 ms 内恢复可响应。',
    actual: 'STATE_WAIT_HW_FREEZE 缺少 EV_TIMEOUT 分支，状态滞留在 STATE_WAIT_HW_FREEZE（rc=0，fallback_cnt=0）。',
    comparison: {
      expected: { state: 'STATE_FALLBACK_BYPASS', description: '5 ms 内切换到安全旁路，恢复响应。' },
      actual: { state: 'STATE_WAIT_HW_FREEZE', description: '收到超时事件后仍停留在等待态，未触发回退。' },
    },
    observation: 'fsm_state == STATE_FALLBACK_BYPASS; fallback_cnt == 1; recovery_ms <= 5',
    log_excerpt: `[00:14.208] [TEST] DT-004 start (chip=8211, state=WAIT_HW_FREEZE)
[00:14.213] [STUB] inject EV_TIMEOUT after 5000us (EV_HW_FROZEN masked)
[00:14.214] [FAIL] dpd_fsm.c:214 ASSERT_EQ(fsm_get_state(), STATE_FALLBACK_BYPASS)
                   expected: 4 (STATE_FALLBACK_BYPASS)
                   actual:   3 (STATE_WAIT_HW_FREEZE)
[00:14.214] [DIAG] trigger_safe_fallback() call_count = 0 (expected 1)`,
  },
  {
    id: 'DT-005', title: 'Overdrive 正常收到 EV_HW_FROZEN 后切回旁路', suite: 'fsm_overdrive',
    kind: 'normal', status: 'passed', duration_ms: 39, file: 'src/fsm/dpd_fsm.c', line: 212,
    ac_ids: ['AC-001'], cp_ids: ['CP-001'], chip: '8211',
    precondition: '状态机处于 STATE_WAIT_HW_FREEZE。',
    trigger: '300 us 内触发 EV_HW_FROZEN。',
    expected: '迁移至 STATE_FALLBACK_BYPASS 并记录恢复耗时。',
    actual: '状态切换成功，耗时 0.3 ms。',
    observation: 'state == STATE_FALLBACK_BYPASS',
  },
  {
    id: 'DT-001', title: '8211 通道 BUSY 态拦截重复节能退出 IPC', suite: 'pimc_ipc',
    kind: 'abnormal', status: 'passed', duration_ms: 48, file: 'src/fm/pimc/pimc_exit.c', line: 89,
    ac_ids: ['AC-001'], cp_ids: ['CP-001'], chip: '8211',
    precondition: 'CHIP_8211；通道 0 处于 PIMC_IPC_BUSY，冲突计数 = 0。',
    trigger: '再次调用 PimcEnergyExit(0)。',
    expected: '短锁检测冲突后解锁返回 ERR_IPC_CONFLICT，不调用 XhacSendIpc。',
    actual: '返回 -24 (ERR_IPC_CONFLICT)，XhacSendIpc 调用 0 次，BUSY 标志保持。',
    observation: 'ret == ERR_IPC_CONFLICT && ipc_calls == 0',
  },
  {
    id: 'DT-003', title: '锁外调用 XhacSendIpc 验证无持锁跨模块死锁', suite: 'pimc_ipc',
    kind: 'concurrency', status: 'passed', duration_ms: 74, file: 'src/fm/pimc/pimc_exit.c', line: 96,
    ac_ids: ['AC-003'], cp_ids: ['CP-001'], chip: '8211',
    precondition: 'XhacSendIpc 桩函数断言进入时 g_stPimcLock 未被持有。',
    trigger: '多线程并发调用 PimcEnergyExit(0..3)。',
    expected: '进入跨核 IPC 时自旋锁始终为 unlocked。',
    actual: '200 次并发调用锁状态检查全部通过。',
    observation: 'lock_held_in_ipc == false',
  },
  {
    id: 'DT-007', title: 'LUT 双缓冲乒乓切换非法 bank 索引边界保护', suite: 'dpd_lut',
    kind: 'boundary', status: 'passed', duration_ms: 28, file: 'src/dpd/dpd_lut_update.c', line: 144,
    ac_ids: ['AC-001'], cp_ids: ['CP-002'], chip: '8211 / 6229',
    precondition: 'DPD_MAX_BANKS = 2。',
    trigger: '传入 next_bank = 2 和 255 调用 dpd_commit_lut_bank()。',
    expected: '立即返回 -EINVAL，不写硬件切换寄存器。',
    actual: '返回 -22 (-EINVAL)，寄存器写计数 = 0。',
    observation: 'ret == -EINVAL && reg_writes == 0',
  },
  {
    id: 'DT-006', title: '6229 平台节能退出保持原路径零行为变化', suite: 'chip_compat',
    kind: 'chip_diff', status: 'passed', duration_ms: 41, file: 'src/fm/pimc/pimc_exit.c', line: 84,
    ac_ids: ['AC-003'], cp_ids: ['CP-001'], chip: '6229',
    precondition: '非 CHIP_8211（6229 编译宏）。',
    trigger: '调用 PimcEnergyExit(0)。',
    expected: '不触发冲突拦截，直接透传 XhacSendIpc 返回值。',
    actual: '6229 路径完全一致，冲突计数未变化。',
    observation: 'ipc_calls == 1 && conflict_cnt == 0',
  },
  {
    id: 'DT-012', title: '高温突发静音期热记忆滤波衰减边界核对', suite: 'thermal_comp',
    kind: 'boundary', status: 'skipped', duration_ms: 0, file: 'src/dpd/thermal_comp.c', line: 72,
    ac_ids: [], cp_ids: [], chip: '8211',
    precondition: '仅在夜间高温专项套件中启用。',
    trigger: '本轮增量聚焦 FSM 与 PIMC，按门禁白名单跳过无关热模型长用例。',
    expected: '显式留痕跳过原因，不计入通过。',
    actual: '已按白名单策略跳过（非阻断）。',
    observation: 'skipped_with_reason == true',
  },
]

export const sampleBlockedDt: DtGateReport = {
  id: 'example',
  task_id: 'ISS-048',
  project: 'RF-Lab/rf_dpd_core',
  title: 'DPD 状态机过载保护与 PIMC 退出 DT 门禁',
  branch: 'fix/dpd-timeout',
  commit_sha: '9f3c21b8e4a0d5c2b19a7e6f4c3d2a1b8e7f6d5c',
  suite: 'full',
  verdict: 'BLOCK',
  summary: 'DPD 状态机超时后未回退，增量分支覆盖率还差 2.5 个百分点。',
  started: 0,
  duration_ms: 18400,
  chips: ['8211', '6229'],
  suites: blockedSuites,
  rules: [
    { id: 'R1', label: 'DT 用例零失败', actual: '69 通过 / 1 失败 / 2 跳过', threshold: '0 失败', passed: false, blocking: true, note: 'fsm_overdrive 套件 DT-004 断言失败：缺少 EV_TIMEOUT 分支' },
    { id: 'R2', label: '增量行覆盖率', actual: '89.2%', threshold: '≥ 85.0%', passed: true, blocking: true, note: '3 个变更文件新增代码行覆盖达标' },
    { id: 'R3', label: '增量分支覆盖率', actual: '72.5%', threshold: '≥ 75.0%', passed: false, blocking: true, note: 'src/fsm/dpd_fsm.c 缺失超时与中断重入 2 条异常分支' },
    { id: 'R4', label: '双芯片编译与回归', actual: '8211 · 6229 均已执行', threshold: '覆盖全部目标芯片', passed: true, blocking: true, note: 'CHIP_8211 与 6229 构建均零告警通过' },
    { id: 'R5', label: '静态检查 / ASan', actual: '0 高危告警', threshold: '0 高危', passed: true, blocking: false, note: '未检出数组越界、空指针或锁未释放' },
  ],
  cases: keyCases,
  coverage: [
    {
      file: 'src/fsm/dpd_fsm.c', lines_hit: 36, lines_total: 42, branches_hit: 11, branches_total: 18,
      threshold_branch: 75, missing_branches: ['L214: EV_TIMEOUT 分支未实现', 'L221: 连续两次 Overdrive 中断重入分支未覆盖'],
    },
    {
      file: 'src/fm/pimc/pimc_exit.c', lines_hit: 29, lines_total: 31, branches_hit: 14, branches_total: 16,
      threshold_branch: 75, missing_branches: ['L108: Reset 与 ACK 回调并发竞争边界'],
    },
    {
      file: 'src/dpd/dpd_lut_update.c', lines_hit: 18, lines_total: 20, branches_hit: 4, branches_total: 6,
      threshold_branch: 75, missing_branches: [],
    },
  ],
  logs: [
    { time: '00:00.4', level: 'INFO', stage: '环境准备', message: '检出分支 fix/dpd-timeout @ 9f3c21b8（8211 / 6229 双目标构建）' },
    { time: '00:05.1', level: 'INFO', stage: '构建打桩', message: 'clang -fsanitize=address 编译测试桩完成，零告警' },
    { time: '00:09.6', level: 'INFO', stage: '套件执行', message: 'pimc_ipc (24/24)、dpd_lut (16/16)、chip_compat (12/12) 全部通过' },
    { time: '00:14.2', level: 'ERROR', stage: '套件执行', message: 'fsm_overdrive · DT-004 失败：dpd_fsm.c:214 预期 STATE_FALLBACK_BYPASS，实际 STATE_WAIT_HW_FREEZE' },
    { time: '00:16.9', level: 'WARN', stage: '覆盖率汇总', message: 'src/fsm/dpd_fsm.c 增量分支覆盖率 61.1%，拉低总分支覆盖率至 72.5%（门限 75.0%）' },
    { time: '00:18.4', level: 'ERROR', stage: '门禁裁决', message: '门禁结论：BLOCK（阻断合入），共 2 项阻断原因待修复' },
  ],
}

export const samplePassedDt: DtGateReport = {
  ...sampleBlockedDt,
  commit_sha: 'c48e9102a7b4f13d8c9e2a5f6b7d8c9e0a1b2c3d',
  verdict: 'PASS',
  summary: '超时后 1.2 ms 内切换到安全旁路，70 条已执行用例全部通过。',
  duration_ms: 17900,
  suites: blockedSuites.map(s => s.id === 'fsm_overdrive' ? { ...s, passed: 18, failed: 0, duration_ms: 4410 } : s),
  rules: [
    { id: 'R1', label: 'DT 用例零失败', actual: '70 通过 / 0 失败 / 2 跳过', threshold: '0 失败', passed: true, blocking: true, note: '全部必选套件通过，thermal_comp 按白名单跳过 2 条' },
    { id: 'R2', label: '增量行覆盖率', actual: '94.6%', threshold: '≥ 85.0%', passed: true, blocking: true, note: '全部变更文件行覆盖均高于门限' },
    { id: 'R3', label: '增量分支覆盖率', actual: '85.0%', threshold: '≥ 75.0%', passed: true, blocking: true, note: 'dpd_fsm.c 新增超时与重入异常分支均已命中' },
    { id: 'R4', label: '双芯片编译与回归', actual: '8211 · 6229 均已执行', threshold: '覆盖全部目标芯片', passed: true, blocking: true, note: '8211 生效路径与 6229 兼容路径均通过' },
    { id: 'R5', label: '静态检查 / ASan', actual: '0 高危告警', threshold: '0 高危', passed: true, blocking: false, note: '无内存与锁异常' },
  ],
  cases: keyCases.map(c => c.id !== 'DT-004' ? c : {
    ...c,
    title: '等待硬件冻结超时后，状态机切换到安全旁路',
    status: 'passed',
    duration_ms: 145,
    actual: '触发 EV_TIMEOUT 后在 1.2 ms 内调用 trigger_safe_fallback() 并安全迁移至 STATE_FALLBACK_BYPASS。',
    comparison: undefined,
    log_excerpt: undefined,
  }),
  coverage: [
    { file: 'src/fsm/dpd_fsm.c', lines_hit: 40, lines_total: 42, branches_hit: 15, branches_total: 18, threshold_branch: 75, missing_branches: [] },
    { file: 'src/fm/pimc/pimc_exit.c', lines_hit: 30, lines_total: 31, branches_hit: 14, branches_total: 16, threshold_branch: 75, missing_branches: [] },
    { file: 'src/dpd/dpd_lut_update.c', lines_hit: 18, lines_total: 20, branches_hit: 5, branches_total: 6, threshold_branch: 75, missing_branches: [] },
  ],
  logs: [
    { time: '00:00.4', level: 'INFO', stage: '环境准备', message: '检出分支 fix/dpd-timeout @ c48e9102（8211 / 6229 双目标构建）' },
    { time: '00:05.0', level: 'INFO', stage: '构建打桩', message: 'clang -fsanitize=address 编译测试桩完成，零告警' },
    { time: '00:13.8', level: 'INFO', stage: '套件执行', message: '全部 4 个执行套件 70/70 用例通过，DT-004 超时回退验证通过（1.2 ms）' },
    { time: '00:17.2', level: 'INFO', stage: '覆盖率汇总', message: '增量行覆盖 94.6% · 分支覆盖 85.0%，全部满足门禁红线' },
    { time: '00:17.9', level: 'INFO', stage: '门禁裁决', message: '门禁结论：PASS（允许合入）' },
  ],
}

export function buildSimulatedReport(input: {
  id: string
  branch: string
  suite: DtSuite
  chipTarget?: DtChipTarget
  task?: WorkbenchTask
  simulateFail?: boolean
}): DtGateReport {
  const targetKey = input.chipTarget ?? 'all'
  const chips = CHIP_TARGETS[targetKey].chips
  const shouldBlock = input.simulateFail ?? (input.task?.id === 'ISS-048' && targetKey !== '6229')
  const template = shouldBlock ? sampleBlockedDt : samplePassedDt
  const byChipSuites = template.suites.filter(s => targetKey === 'all' || s.chips.includes(targetKey))
  const suites = input.suite === 'concurrency'
    ? byChipSuites.filter(s => s.id === 'fsm_overdrive' || s.id === 'pimc_ipc')
    : input.suite === 'chip_diff'
      ? byChipSuites.filter(s => s.id === 'chip_compat' || s.id === 'fsm_overdrive')
      : byChipSuites
  const selectedSuites = suites.map(s => ({ ...s, chips: s.chips.filter(chip => chips.includes(chip)) }))
  const cases = template.cases.filter(c => selectedSuites.some(s => s.id === c.suite)).map(c => {
    if (targetKey === 'all') return c
    return {
      ...c, chip: targetKey,
      precondition: c.precondition.replace('CHIP_8211', 'CHIP_' + targetKey),
      log_excerpt: c.log_excerpt?.replace('chip=8211', 'chip=' + targetKey),
    }
  })
  const coverage = template.coverage.filter(f => selectedSuites.some(s => s.module === f.file))
  const stats = evaluateGate(cases, coverage, [], selectedSuites)
  const rules = template.rules.map(r => {
    switch (r.id) {
      case 'R1': return {
        ...r, actual: stats.passed + ' 通过 / ' + stats.failed + ' 失败 / ' + stats.skipped + ' 跳过',
        passed: stats.failed === 0, note: stats.failed ? r.note : '本次执行的用例全部通过',
      }
      case 'R2': return { ...r, actual: stats.linePct + '%', passed: stats.linePct >= 85, note: coverage.length + ' 个变更文件' }
      case 'R3': return { ...r, actual: stats.branchPct + '%', passed: stats.branchPct >= 75 }
      case 'R4': return { ...r, label: '目标芯片编译与回归', actual: chips.join(' / ') + ' 已执行', note: '目标芯片构建及测试桩均零告警通过' }
      default: return r
    }
  })
  const { verdict, blockingReasons } = evaluateGate(cases, coverage, rules, selectedSuites)
  const branch = input.branch.trim() || 'feature/rf-dt'
  const summary = verdict === 'PASS'
    ? stats.passed + ' 条已执行用例全部通过，增量覆盖率达标。'
    : blockingReasons.join('，') + '。'
  const logs = template.logs.map(l => {
    if (l.stage === '环境准备') return { ...l, message: branch + ' @ ' + template.commit_sha.slice(0, 8) + ' · ' + chips.join(' / ') }
    if (l.stage === '套件执行' && l.level === 'INFO') return { ...l, message: selectedSuites.map(s => s.id).join(' · ') }
    if (l.stage === '覆盖率汇总') return { ...l, message: '增量行覆盖 ' + stats.linePct + '% · 分支覆盖 ' + stats.branchPct + '%' }
    if (l.stage === '门禁裁决') return { ...l, message: verdict + ' · ' + summary }
    return l
  })
  return {
    ...structuredClone(template),
    id: input.id,
    task_id: input.task?.id ?? '',
    title: input.task ? input.task.title + ' · DT 门禁' : branch + ' · ' + SUITE_LABELS[input.suite],
    branch, suite: input.suite, chips,
    suites: selectedSuites, rules, coverage, cases, logs, summary, verdict,
    started: Date.now(),
  }
}

const STORAGE_KEY = 'frontier.rf.dt.reports.v2'

export function loadDtReports(): DtGateReport[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveDtReports(reports: DtGateReport[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(reports.slice(0, 20)))
  } catch { /* ignore quota */ }
}
