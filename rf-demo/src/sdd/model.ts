import { linkedWorkLabel } from '../data.ts'

export const STEPS = ['spec', 'design', 'code', 'dt'] as const
export type SddStep = typeof STEPS[number]
export type GitMode = 'repo' | 'worktree'
export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled'
export type RunStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled'
export type ChatMode = 'ask' | 'revise'

export const STEP_META: Record<SddStep, { index: number; label: string; title: string; agent: string; file: string }> = {
  spec: { index: 1, label: '需求规格', title: '拆解需求与验收项', agent: 'Spec Agent', file: '需求规格.md' },
  design: { index: 2, label: '详细设计', title: '编写详设与测试计划', agent: 'Design Agent', file: '详细设计.md' },
  code: { index: 3, label: '代码变更', title: '生成代码变更', agent: 'Code Agent', file: '变更摘要.md' },
  dt: { index: 4, label: 'DT 用例', title: 'DT 用例设计', agent: 'DT Behavior', file: 'DT用例.md' },
}

export const RUN_STATES: Record<RunStatus, string> = {
  running: '执行中',
  waiting: '待推进',
  completed: '已完成',
  failed: '执行失败',
  cancelled: '已停止',
}

export const QUALITY_LABELS = { PASS: '通过', CLARIFY: '需澄清', BLOCK: '信息不足' } as const
export const EVIDENCE_LABELS = { verified_code: '源码已核实', pre_doc: '特性文档推断', unverified: '待核实' } as const
export const STATE_KIND_LABELS = { shared_state: '共享状态', fsm: '状态机', lock: '锁 / 临界区' } as const
export const DEPTH = { auto: '自动判断', light: '轻量', standard: '标准', full: '完整' } as const
export const REVIEW_AREAS = { requirements: '需求覆盖', algorithm: '算法与精度', engineering: '工程约束', verification: '验证策略' } as const
export type Depth = keyof typeof DEPTH
export interface DesignReview {
  status: 'running' | 'done' | 'failed' | 'cancelled'
  based_on: { spec_v: number; design_v: number }
  attempt: string
  stage: string
  error: string
  data: {
    decision: 'PASS' | 'REWORK'
    summary: string
    checks: Record<keyof typeof REVIEW_AREAS, string>
    findings: {
      area: keyof typeof REVIEW_AREAS; severity: 'blocker' | 'suggestion'
      ac_id: string; cp_id: string; evidence: string; action: string
    }[]
  } | null
}
export const DFX_LABELS = {
  reliability: '可靠性', concurrency: '并发与死锁', realtime: '实时性', compatibility: '兼容性', observability: '可观测性',
} as const
export const CP_STATUS_LABELS = { implemented: '已按详设落地', adjusted: '微调后落地', skipped: '未实施' } as const
export const DT_KIND_LABELS = { normal: '正常', abnormal: '异常', boundary: '边界', concurrency: '并发', chip_diff: '芯片差异' } as const

export interface OpenQuestion {
  id: string; blocking: boolean; question: string; default_assumption: string; resolution: string
}
export interface SpecData {
  title: string
  depth?: Exclude<Depth, 'auto'>
  domain_requirements?: { id: string; title: string; requirement: string; ac_ids: string[] }[]
  feasibility?: string
  quality_gate: keyof typeof QUALITY_LABELS
  quality_summary: string
  targets: string[]
  problem: { current: string; expected: string; delta: string }
  acceptance_criteria: { id: string; scenario: string; criterion: string; scope: string }[]
  non_goals: string[]
  open_questions: OpenQuestion[]
  impact: { primary_feature: string; feature_docs: string[]; scenarios: string[]; flows: string[]; modules: string[] }
  candidate_cps: {
    id: string; module: string; file: string; symbol: string; reason: string; evidence: keyof typeof EVIDENCE_LABELS
  }[]
  revision_note: string
}

export interface StateContract {
  resource: string
  kind: keyof typeof STATE_KIND_LABELS
  contexts: string[]
  lifecycle: { init: string; acquire: string; release: string; fault_cleanup: string }
  concurrency_rule: string
}
export interface FinalCp {
  id: string; from_ccp: string[]; ac_ids: string[]; module: string; file: string; symbol: string
  change: string; exception: string; compatibility: string
}
export interface DesignData {
  design_goal: string
  architecture?: { module: string; responsibility: string; interface: string }[]
  data_structures?: { name: string; fields: string; lifetime: string }[]
  algorithms?: { name: string; formula: string; parameters: string; precision: string; boundaries: string }[]
  reuse: { mechanism: string; location: string; usage: string }[]
  solution: { selected: string; rationale: string; alternatives: { name: string; rejected_reason: string }[] }
  flow: { current: string; target: string }
  final_cps: FinalCp[]
  state_contracts: StateContract[]
  scope_guard: { allowed_paths: string[]; forbidden: string[]; invariants: string[] }
  dfx: { aspect: keyof typeof DFX_LABELS; impact: string; mitigation: string }[]
  test_plan: { cp_id: string; ac_ids: string[]; scenarios: string[]; observation: string }[]
  risks: string[]
  revision_note: string
}

export interface GitFileChange {
  path: string; status: string; added: number; deleted: number; in_scope: boolean
}
export interface CodeData {
  summary: string
  cp_results: { cp_id: string; status: keyof typeof CP_STATUS_LABELS; files: string[]; note: string }[]
  checks: { command: string; status: 'passed' | 'failed' | 'not_run'; note: string }[]
  notes: string[]
  revision_note: string
  git_facts?: {
    branch: string; base_sha: string; changed_files: GitFileChange[]; out_of_scope_files: string[]; diff_file: string
  }
}

export interface DtCase {
  id: string; title: string; kind: keyof typeof DT_KIND_LABELS; ac_ids: string[]; cp_ids: string[]
  precondition: string; trigger: string; before_behavior: string; expected_behavior: string; observation: string
}
export interface DtData {
  summary: string
  coverage: { ac_id: string; cp_ids: string[]; case_ids: string[]; covered: boolean }[]
  cases: DtCase[]
  code_gaps: string[]
  revision_note: string
}

export interface StepEnvelope<T> {
  status: StepStatus
  version: number
  stale: boolean
  stale_reason: string
  started: number | null
  ended: number | null
  stage: string
  logs: string[]
  error: string
  based_on: Record<string, number>
  assumptions_spec_v?: number | null
  pending_revision?: string
  attempt?: string
  data: T | null
}

export interface SddRevision {
  id: number
  step: SddStep
  mode: ChatMode
  prompt: string
  answer: string
  version_after: number
  at: number
}

export interface SddRun {
  schema_version: 'sdd.v1'
  design_review?: DesignReview
  id: string
  project: string
  profile: string
  task_id: string
  title: string
  raw_requirement: string
  requirement_files?: {name: string; chars: number}[]
  git: {
    mode: GitMode
    base_branch: string
    base_sha: string
    branch: string
    branch_created: boolean
    worktree_path: string | null
  }
  pre_knowledge: { dir: string; available: boolean; count: number }
  status: RunStatus
  current_step: SddStep
  started: number
  updated: number
  files: string[]
  steps: {
    spec: StepEnvelope<SpecData>
    design: StepEnvelope<DesignData>
    code: StepEnvelope<CodeData>
    dt: StepEnvelope<DtData>
  }
  revisions: SddRevision[]
  markdowns?: Partial<Record<SddStep, string>>
  diff?: string
}

export interface SddRunSummary {
  id: string; project: string; task_id: string; title: string; status: RunStatus
  current_step: SddStep; stage: string; completed_steps: number
  branch: string; git_mode: GitMode; started: number; updated: number; files: string[]
}

export interface SddProjectInfo {
  profile: string; base_branch: string; feature_dir: string; has_feature_dir: boolean; valid: boolean
}

export interface SddSnapshot {
  codex: boolean
  git: boolean
  projects: Record<string, SddProjectInfo>
  runs: SddRunSummary[]
}

export function blockingQuestions(spec: SpecData | null | undefined) {
  if (!spec) return []
  return spec.open_questions.filter(q => q.blocking && !q.resolution.trim())
}

export function shouldFoldRequirement(raw: string, files?: SddRun['requirement_files']): boolean {
  if (files?.length) return true
  const text = raw.trim()
  return text.includes('【需求附件 · ') || Array.from(text).length > 320 || text.split('\n').length > 5
}

export function specBlockReason(spec: SpecData | null | undefined) {
  if (!spec || spec.quality_gate === 'BLOCK') return '需求信息不足'
  if (!spec.acceptance_criteria.length || spec.acceptance_criteria.some(item => !item.criterion.trim())) return '请补充验收标准'
  if (blockingQuestions(spec).some(q => !q.default_assumption.trim())) return '请答复阻断问题'
  return ''
}

export function nextStep(step: SddStep): SddStep | null {
  const index = STEPS.indexOf(step)
  return index >= 0 && index < STEPS.length - 1 ? STEPS[index + 1] : null
}

export function stepCurrent(run: SddRun, step: SddStep): boolean {
  const item = run.steps[step]
  return item.status === 'done' && !!item.data && !item.error && !item.stale &&
    STEPS.slice(0, STEPS.indexOf(step)).every(k => item.based_on[k + '_v'] === run.steps[k].version)
}

export function currentReview(run: SddRun) {
  const review = run.design_review
  return review && review.based_on.spec_v === run.steps.spec.version &&
    review.based_on.design_v === run.steps.design.version && stepCurrent(run, 'spec') && stepCurrent(run, 'design')
    ? review : undefined
}

export function needsReview(run: SddRun) {
  const current = currentReview(run)
  return !!run.design_review && (current?.status !== 'done' || current.data?.decision !== 'PASS')
}

export function requiredStep(run: SddRun, target: SddStep): SddStep | undefined {
  const spec = run.steps.spec
  for (const step of STEPS.slice(0, STEPS.indexOf(target))) {
    if (!stepCurrent(run, step)) return step
    if (step === 'design' && needsReview(run)) return 'design'
    if (step === 'spec') {
      const questions = blockingQuestions(spec.data)
      if (specBlockReason(spec.data) ||
        (questions.length && run.steps.design.assumptions_spec_v !== spec.version)) return 'spec'
    }
  }
}

function dependencies(run: SddRun, step: SddStep) {
  return Object.fromEntries(STEPS.slice(0, STEPS.indexOf(step)).map(k => [k + '_v', run.steps[k].version]))
}

export function markDownstreamStale(run: SddRun, step: SddStep): SddRun {
  const idx = STEPS.indexOf(step)
  const label = STEP_META[step].label
  const ver = run.steps[step].version
  const steps = { ...run.steps }
  for (const later of STEPS.slice(idx + 1)) {
    const entry = steps[later]
    if (entry.data) {
      steps[later] = { ...entry, stale: true, stale_reason: `${label}已更新至 v${ver}` } as never
    }
  }
  const updated = { ...run, steps, current_step: step }
  updated.status = !needsReview(updated) && STEPS.every(k => stepCurrent(updated, k)) ? 'completed' : 'waiting'
  return updated
}

const cell = (value: string) => value.trim().replaceAll('|', '\\|').replaceAll('\n', '<br>')

export function renderMarkdown(run: SddRun, step: SddStep): string {
  const baseRef = `\`${run.git.base_branch || 'HEAD'} @ ${run.git.base_sha.slice(0, 7)}\``
  const task = linkedWorkLabel(run.task_id)

  if (step === 'spec') {
    const info = run.steps.spec
    const data = info.data
    if (!data) return ''
    const lines = [
      `# 需求规格 · ${run.title}`,
      '',
      `- 项目：\`${run.project}\` ｜ ${task} ｜ 适用目标：${data.targets.join('、') || '通用'}`,
      `- 质量判定：**${data.quality_gate}（${QUALITY_LABELS[data.quality_gate]}）** — ${data.quality_summary}`,
      `- 版本：v${info.version}（基线 ${baseRef}）`,
      '',
      '## 1. 原始需求（只读留存）', '', '> ' + run.raw_requirement.replaceAll('\n', '\n> '), '',
    ]
    let sec = 2
    if (data.domain_requirements?.length) {
      lines.push(`## ${sec++}. 领域需求`, '')
      for (const dr of data.domain_requirements) {
        lines.push(`### ${dr.id} · ${dr.title}`, dr.requirement, '', '关联验收项　' + dr.ac_ids.join('、'), '')
      }
    }
    if (data.depth) lines.push('**设计深度**　' + DEPTH[data.depth], '')
    if (data.feasibility) lines.push('**可行性分析**　' + data.feasibility, '')
    if (data.open_questions.length) {
      lines.push(`## ${sec}. 待澄清问题（Open Questions）`, '')
      for (const q of data.open_questions) {
        if (q.resolution.trim()) lines.push(`- **${q.id}**（已确认）：${q.question} → **${q.resolution}**`)
        else lines.push(`- **${q.id}**（${q.blocking ? '阻断' : '提示'}）：${q.question}（默认假设：${q.default_assumption}）`)
      }
      lines.push('')
      sec += 1
    }
    lines.push(
      `## ${sec}. 行为差分（Current → Expected → Delta）`, '',
      `- **当前行为**：${data.problem.current}`,
      `- **期望行为**：${data.problem.expected}`,
      `- **行为差分**：${data.problem.delta}`, '',
      `## ${sec + 1}. 验收标准与非目标`, '',
    )
    if (data.acceptance_criteria.length) {
      lines.push('| ID | 场景 | 验收条件 | 范围 |', '| --- | --- | --- | --- |')
      for (const ac of data.acceptance_criteria) {
        lines.push(`| ${ac.id} | ${cell(ac.scenario)} | ${cell(ac.criterion)} | ${cell(ac.scope || '通用')} |`)
      }
      lines.push('')
    }
    if (data.non_goals.length) {
      lines.push('**Non-Goals（明确不纳入本次范围）**')
      for (const ng of data.non_goals) lines.push(`- ${ng}`)
      lines.push('')
    }
    const imp = data.impact
    lines.push(
      `## ${sec + 2}. 影响范围与 Candidate Change Points`, '',
      `- **主特性**：${imp.primary_feature}`,
      ...(imp.feature_docs.length ? ['- **命中特性文档**：' + imp.feature_docs.map(d => `\`${d}\``).join('、')] : []),
      ...(imp.scenarios.length ? ['- **涉及场景**：' + imp.scenarios.join('、')] : []),
      ...(imp.flows.length ? ['- **涉及流程**：' + imp.flows.map(f => `\`${f}\``).join('、')] : []),
      ...(imp.modules.length ? ['- **涉及模块**：' + imp.modules.map(m => `\`${m}\``).join('、')] : []),
      '',
    )
    if (data.candidate_cps.length) {
      lines.push('| CCP | 模块 | 文件与符号 | 原因 | 证据 |', '| --- | --- | --- | --- | --- |')
      for (const c of data.candidate_cps) {
        const loc = c.symbol ? `\`${c.file} :: ${c.symbol}\`` : `\`${c.file}\``
        lines.push(`| ${c.id} | ${cell(c.module)} | ${loc} | ${cell(c.reason)} | ${EVIDENCE_LABELS[c.evidence]} |`)
      }
      lines.push('')
    }
    return lines.join('\n')
  }

  if (step === 'design') {
    const info = run.steps.design
    const data = info.data
    if (!data) return ''
    const targets = run.steps.spec.data?.targets.join('、') || '通用'
    const specV = info.based_on.spec_v ?? run.steps.spec.version
    const lines = [
      `# 详细设计 · ${run.title}`, '',
      `- ${task} ｜ 适用目标：${targets} ｜ 依据规格：需求规格 v${specV}（基线 ${baseRef}）`,
      `- 设计目标：${data.design_goal}`, '',
      '## 1. 方案决策与复用', '',
      `- **选定方案**：${data.solution.selected}`,
      `- **选择理由**：${data.solution.rationale}`,
    ]
    if (data.reuse.length) {
      lines.push('- **已有机制复用**：')
      for (const r of data.reuse) lines.push(`  - \`${r.mechanism}\`${r.location ? `（\`${r.location}\`）` : ''}：${r.usage}`)
    }
    if (data.solution.alternatives.length) {
      lines.push('- **未采纳方案**：')
      for (const a of data.solution.alternatives) lines.push(`  - *${a.name}*：${a.rejected_reason}`)
    }
    lines.push(
      '', '## 2. 流程变化（Current → Target）', '',
      '**修改前（Current Flow）**', '```text', data.flow.current, '```', '',
      '**修改后（Target Flow）**', '```text', data.flow.target, '```', '',
    )
    let sec = 3
    if (data.architecture?.length || data.data_structures?.length) {
      lines.push(`## ${sec++}. 模块与数据结构`, '')
      for (const m of data.architecture ?? []) lines.push(`- **${m.module}**　${m.responsibility}　${m.interface}`)
      for (const d of data.data_structures ?? []) lines.push(`- **${d.name}**　${d.fields}　${d.lifetime}`)
      lines.push('')
    }
    if (data.algorithms?.length) {
      lines.push(`## ${sec++}. 核心算法`, '')
      for (const a of data.algorithms) lines.push(`### ${a.name}`, '', '```text', a.formula, '```', '',
        '- 参数与单位　' + a.parameters, '- 精度与取整　' + a.precision, '- 边界与异常　' + a.boundaries, '')
    }
    if (data.state_contracts.length) {
      lines.push(
        `## ${sec}. 共享状态生命周期与并发契约`, '',
        '| 资源 / 类型 | 触达上下文 | 生命周期闭环（Init → 置位 → 正常释放 → 异常/超时清理） | 并发与防死锁约束 |',
        '| --- | --- | --- | --- |',
      )
      for (const sc of data.state_contracts) {
        const lc = sc.lifecycle
        const cycle = [
          lc.init && `**Init**：${cell(lc.init)}`,
          lc.acquire && `**置位**：${cell(lc.acquire)}`,
          lc.release && `**释放**：${cell(lc.release)}`,
          lc.fault_cleanup && `**异常清理**：${cell(lc.fault_cleanup)}`,
        ].filter(Boolean).join('<br>')
        lines.push(`| \`${cell(sc.resource)}\`<br>${STATE_KIND_LABELS[sc.kind]} | ${cell(sc.contexts.join('、'))} | ${cycle} | ${cell(sc.concurrency_rule)} |`)
      }
      lines.push('')
      sec += 1
    }
    lines.push(`## ${sec}. Final Change Points`, '')
    if (data.final_cps.length) {
      lines.push('| CP | 来源 CCP | 覆盖 AC | 模块 | 位置 | 改动摘要 |', '| --- | --- | --- | --- | --- | --- |')
      for (const c of data.final_cps) {
        const loc = c.symbol ? `\`${c.file} :: ${c.symbol}\`` : `\`${c.file}\``
        lines.push(`| ${c.id} | ${c.from_ccp.join(', ') || '—'} | ${c.ac_ids.join(', ') || '—'} | ${cell(c.module)} | ${loc} | ${cell(c.change)} |`)
      }
      lines.push('')
      for (const c of data.final_cps) {
        const loc = c.symbol ? `\`${c.file} :: ${c.symbol}\`` : `\`${c.file}\``
        lines.push(`### ${c.id} · ${loc}`, `- **改动细节**：${c.change}`)
        if (c.exception) lines.push(`- **异常与回退**：${c.exception}`)
        if (c.compatibility) lines.push(`- **芯片 / 平台兼容**：${c.compatibility}`)
        lines.push('')
      }
    }
    sec += 1
    lines.push(`## ${sec}. 编码护栏与验证底线`, '')
    if (data.scope_guard.allowed_paths.length) lines.push('- **允许改动文件**：' + data.scope_guard.allowed_paths.map(p => `\`${p}\``).join('、'))
    if (data.scope_guard.forbidden.length) {
      lines.push('- **禁止事项**：', ...data.scope_guard.forbidden.map(x => `  - ${x}`))
    }
    if (data.scope_guard.invariants.length) {
      lines.push('- **不变量（必须保持）**：', ...data.scope_guard.invariants.map(x => `  - ${x}`))
    }
    lines.push('')
    if (data.dfx.length) {
      lines.push('### 实质 DFX 影响')
      for (const d of data.dfx) lines.push(`- **${DFX_LABELS[d.aspect]}**：${d.impact} → ${d.mitigation}`)
    }
    lines.push('')
    if (data.test_plan.length) {
      lines.push('### 测试策略（详细行为用例见 Step 4 `DT用例.md`）', '', '| CP | 关联 AC | 必测场景 | 关键观测点 |', '| --- | --- | --- | --- |')
      for (const t of data.test_plan) {
        lines.push(`| ${t.cp_id} | ${t.ac_ids.join(', ') || '—'} | ${cell(t.scenarios.join('、'))} | ${cell(t.observation)} |`)
      }
      lines.push('')
    }
    if (data.risks.length) {
      lines.push('### 遗留风险', '', ...data.risks.map(r => `- ${r}`))
    }
    return lines.join('\n')
  }

  if (step === 'code') {
    const data = run.steps.code.data
    if (!data) return ''
    const gf = data.git_facts
    const lines = [
      `# 变更摘要 · ${run.title}`, '',
      `- 目标分支：\`${gf?.branch || run.git.branch}\`（基线 \`${(gf?.base_sha || run.git.base_sha).slice(0, 7)}\`，工作区未自动提交）`,
      `- 变更总述：${data.summary}`, '',
      '## 1. Final Change Points 落地核对', '',
    ]
    if (data.cp_results.length) {
      lines.push('| CP | 状态 | 涉及文件 | 落地说明 |', '| --- | --- | --- | --- |')
      for (const r of data.cp_results) {
        lines.push(`| ${r.cp_id} | ${CP_STATUS_LABELS[r.status]} | ${r.files.map(f => `\`${f}\``).join('、') || '—'} | ${cell(r.note)} |`)
      }
      lines.push('')
    }
    lines.push('## 2. 实际变更文件（Git 核验）', '')
    if (gf?.changed_files.length) {
      lines.push('| 文件 | 状态 | 增删行 | 详设范围核验 |', '| --- | --- | --- | --- |')
      for (const f of gf.changed_files) {
        lines.push(`| \`${f.path}\` | ${f.status} | +${f.added} / -${f.deleted} | ${f.in_scope ? '范围内' : '**超出详设范围**'} |`)
      }
    } else {
      lines.push('当前分支相对基线暂无文件差异。')
    }
    if (data.checks.length) {
      lines.push('', '## 3. 自检与构建验证', '', ...data.checks.map(c => `- \`${c.command}\`：**${c.status}**${c.note ? ' — ' + c.note : ''}`))
    }
    if (data.notes.length) {
      lines.push('', '## 备注与提请复核', '', ...data.notes.map(n => `- ${n}`))
    }
    return lines.join('\n')
  }

  const data = run.steps.dt.data
  if (!data) return ''
  const lines = [
    `# DT 行为用例设计 · ${run.title}`, '',
    `- ${task} ｜ 变更分支：\`${run.git.branch}\``,
    `- 覆盖综述：${data.summary}`, '',
  ]
  if (data.code_gaps.length) {
    lines.push('## 反向核对发现的代码缺口', '', ...data.code_gaps.map(g => `- ${g}`), '')
  }
  if (data.coverage.length) {
    lines.push('## 1. 验收项与 CP 覆盖矩阵', '', '| AC | 关联 CP | 覆盖用例 | 状态 |', '| --- | --- | --- | --- |')
    for (const c of data.coverage) {
      lines.push(`| ${c.ac_id} | ${c.cp_ids.join(', ') || '—'} | ${c.case_ids.join(', ') || '—'} | ${c.covered ? '已覆盖' : '未覆盖'} |`)
    }
    lines.push('')
  }
  lines.push('## 2. 行为用例明细', '')
  for (const c of data.cases) {
    lines.push(
      `### ${c.id} · ${c.title}（${DT_KIND_LABELS[c.kind]}）`,
      `- **关联追踪**：${[c.ac_ids.join(', '), c.cp_ids.join(', ')].filter(Boolean).join(' · ')}`,
      `- **前置条件**：${c.precondition}`,
      `- **触发序列**：${c.trigger}`,
      `- **修改前行为**：${c.before_behavior}`,
      `- **预期行为（修改后）**：${c.expected_behavior}`,
      `- **断言与观测点**：${c.observation}`, '',
    )
  }
  return lines.join('\n')
}

export const sampleDiff = `diff --git a/src/fm/pimc/pimc_ipc.h b/src/fm/pimc/pimc_ipc.h
--- a/src/fm/pimc/pimc_ipc.h
+++ b/src/fm/pimc/pimc_ipc.h
@@ -18,6 +18,9 @@
 #define PIMC_IPC_IDLE 0U
 #define PIMC_IPC_BUSY 1U
+#define ERR_IPC_CONFLICT (-24)
+
+int OmPimcIpcConflictCheck(uint32_t uiChannelId);
 
 #endif
diff --git a/src/fm/pimc/pimc_exit.c b/src/fm/pimc/pimc_exit.c
--- a/src/fm/pimc/pimc_exit.c
+++ b/src/fm/pimc/pimc_exit.c
@@ -84,7 +84,26 @@ int PimcEnergyExit(uint32_t uiChannelId)
     if (uiChannelId >= PIMC_MAX_CH) {
         return ERR_PARAM;
     }
-    return XhacSendIpc(uiChannelId, PIMC_CMD_EXIT);
+#ifdef CHIP_8211
+    spin_lock(&g_stPimcLock);
+    if (OmPimcIpcConflictCheck(uiChannelId) != 0) {
+        g_auiPimcIpcConflictCnt[uiChannelId]++;
+        spin_unlock(&g_stPimcLock);
+        PIMC_LOG_WARN_RL("pimc exit ipc conflict ch=%u", uiChannelId);
+        return ERR_IPC_CONFLICT;
+    }
+    g_auiPimcIpcFlag[uiChannelId] = PIMC_IPC_BUSY;
+    spin_unlock(&g_stPimcLock);
+#endif
+    int ret = XhacSendIpc(uiChannelId, PIMC_CMD_EXIT);
+#ifdef CHIP_8211
+    if (ret != 0) {
+        spin_lock(&g_stPimcLock);
+        g_auiPimcIpcFlag[uiChannelId] = PIMC_IPC_IDLE;
+        spin_unlock(&g_stPimcLock);
+    }
+#endif
+    return ret;
 }`

export const sampleRun: SddRun = {
  schema_version: 'sdd.v1',
  id: 'example',
  project: 'RF-Lab/PIMC-FW',
  profile: 'taihang_rf',
  task_id: 'REQ-019',
  title: 'PIMC 节能退出增加 IPC 冲突状态检查',
  raw_requirement: '8211 平台收到节能退出请求后，当前直接下发 XhacSendIpc 导致并发重入时产生重复 IPC。要求在发送 IPC 前增加冲突状态检查，避免重复下发并保证异常/超时时状态可恢复；6229 平台保持现有行为不变。',
  git: {
    mode: 'repo',
    base_branch: 'main',
    base_sha: '2d38f1a9c4b0e8d1a2c3d4e5f6a7b8c9d0e1f2a3',
    branch: 'sdd/req-019-ipc-conflict',
    branch_created: true,
    worktree_path: null,
  },
  pre_knowledge: { dir: 'docs/feature', available: true, count: 14 },
  status: 'completed',
  current_step: 'dt',
  started: 0,
  updated: 0,
  files: ['需求规格.md', '详细设计.md', '变更摘要.md', 'DT用例.md', 'changes.diff', 'sdd.json'],
  steps: {
    spec: {
      status: 'done', version: 1, stale: false, stale_reason: '', started: 0, ended: 12000, stage: '已完成', logs: ['读取 docs/feature 索引', '核实 PimcEnergyExit 源码', '整理结构化产物'], error: '', based_on: {},
      data: {
        title: 'PIMC 节能退出增加 IPC 冲突状态检查',
        depth: 'standard',
        domain_requirements: [
          { id: 'DR-001', title: '同通道互斥', requirement: '同一通道只能有一次节能退出请求在途，冲突时保留原请求。', ac_ids: ['AC-001'] },
          { id: 'DR-002', title: '故障恢复与兼容', requirement: '失败后允许重试，正常发送和 6229 路径保持原行为。', ac_ids: ['AC-002', 'AC-003'] },
        ],
        feasibility: '可复用通道忙标志和现有锁。需核对 ACK 超时后的清理与重试时序。',
        quality_gate: 'CLARIFY',
        quality_summary: '主场景与平台范围清晰，存在 1 个异常返回码约定待确认（已附默认假设）。',
        targets: ['8211（生效）', '6229（保持不变）'],
        problem: {
          current: 'PimcEnergyExit() 校验通道号后直接调用 XhacSendIpc()。同一通道并发退出时，可能重复发送 IPC。',
          expected: '8211 先检查通道状态，冲突时跳过发送并上报。发送失败或等待 ACK 超时后，通道恢复空闲。',
          delta: '在节能退出入口新增 IPC 冲突占位与拦截路径，并闭合同步失败/超时后的状态清理。',
        },
        acceptance_criteria: [
          { id: 'AC-001', scenario: 'IPC 冲突拦截', criterion: '8211 通道处于节能退出 BUSY 态时再次调用，跳过 XhacSendIpc 并返回 ERR_IPC_CONFLICT，不覆写原标志位。', scope: '8211' },
          { id: 'AC-002', scenario: '同步失败与超时恢复', criterion: 'XhacSendIpc 同步返回失败或异步 ACK 超时（500us）时，通道标志位回滚为 IDLE，后续退出请求可正常执行。', scope: '8211' },
          { id: 'AC-003', scenario: '无冲突与 6229 兼容', criterion: '8211 无冲突路径与 6229 全路径返回值及 IPC 发送内容与修改前完全一致。', scope: '8211 / 6229' },
        ],
        non_goals: ['不修改 XhacSendIpc 底层驱动及跨核消息结构体', '不改变 6229 平台的节能退出流程'],
        open_questions: [
          {
            id: 'OQ-001',
            blocking: true,
            question: '遇到 IPC 冲突时，返回错误码，还是静默丢弃并返回成功？',
            default_assumption: '返回 ERR_IPC_CONFLICT 并记录限频告警与冲突计数',
            resolution: '',
          },
        ],
        impact: {
          primary_feature: 'PIMC Energy Saving',
          feature_docs: ['docs/feature/pimc_energy_saving.md'],
          scenarios: ['Normal Exit', 'IPC Conflict', 'IPC Send Fail', 'IPC Timeout', '6229 Compatibility'],
          flows: ['pimc_energy_exit', 'pimc_ipc_ack'],
          modules: ['pimc', 'xhac'],
        },
        candidate_cps: [
          { id: 'CCP-001', module: 'pimc', file: 'src/fm/pimc/pimc_exit.c', symbol: 'PimcEnergyExit', reason: '节能退出主入口，当前直接调用 XhacSendIpc', evidence: 'verified_code' },
          { id: 'CCP-002', module: 'pimc', file: 'src/fm/pimc/pimc_ipc.h', symbol: 'OmPimcIpcConflictCheck', reason: '冲突检查声明与冲突错误码定义位置', evidence: 'verified_code' },
        ],
        revision_note: '',
      },
    },
    design: {
      status: 'done', version: 1, stale: false, stale_reason: '', assumptions_spec_v: 1, started: 12000, ended: 28000, stage: '已完成', logs: ['复用检查：g_auiPimcIpcFlag / g_stPimcLock', '收敛 Final Change Points 与状态生命周期', '整理结构化产物'], error: '', based_on: { spec_v: 1 },
      data: {
        design_goal: '以短锁占位模式在 PimcEnergyExit 前置冲突检查，消除并发重复 IPC 与持锁跨模块死锁风险。',
        architecture: [
          { module: 'pimc', responsibility: '检查通道、短锁占位并处理失败回滚。', interface: 'PimcEnergyExit(ch)' },
          { module: 'xhac', responsibility: '投递退出请求并回传 ACK，沿用原接口。', interface: 'XhacSendIpc(ch, EXIT)' },
        ],
        data_structures: [{ name: 'g_auiPimcIpcFlag[ch]', fields: '每通道 IDLE / BUSY', lifetime: '模块初始化至复位，单次占位保持至 ACK、失败或超时。' }],
        algorithms: [],
        reuse: [
          { mechanism: 'g_auiPimcIpcFlag / OmPimcIpcConflictCheck', location: 'src/fm/pimc/pimc_ipc.c', usage: '复用既有通道忙状态位与冲突判定函数，不新增全局数组' },
          { mechanism: 'g_stPimcLock', location: 'src/fm/pimc/pimc_exit.c', usage: '复用通道状态自旋锁保护检查与置位短临界区' },
        ],
        solution: {
          selected: '在 PimcEnergyExit 入口采用「短锁检查占位 → 解锁发 IPC → 失败回滚」模式',
          rationale: '改动收口在 pimc 模块，避免持自旋锁调用跨核 IPC 导致死锁，且对 6229 零侵入。',
          alternatives: [
            { name: '在 XhacSendIpc 内统一拦截', rejected_reason: '影响非节能业务全部 IPC，回归面过大且缺乏节能通道语义' },
          ],
        },
        flow: {
          current: 'PimcEnergyExit(ch) → 参数校验 → XhacSendIpc(ch, EXIT)',
          target: 'PimcEnergyExit(ch) → 参数校验 → [短锁] 检查冲突并置位 BUSY → 解锁\n  ├─ [冲突 · 8211] → 限频日志 + 冲突计数 → 返回 ERR_IPC_CONFLICT\n  └─ [已占位]      → XhacSendIpc(ch, EXIT) ─[同步失败]→ 短锁清回 IDLE',
        },
        final_cps: [
          {
            id: 'CP-001', from_ccp: ['CCP-001'], ac_ids: ['AC-001', 'AC-002', 'AC-003'],
            module: 'pimc', file: 'src/fm/pimc/pimc_exit.c', symbol: 'PimcEnergyExit',
            change: '在 8211 分支加短锁调用 OmPimcIpcConflictCheck，冲突时递增计数并解锁返回 ERR_IPC_CONFLICT；无冲突置位 BUSY 后先解锁再调用 XhacSendIpc，若同步失败则加锁清回 IDLE。',
            exception: '非法通道号维持入口直接返回 ERR_PARAM；冲突分支严禁改动原 BUSY 标志位。',
            compatibility: '使用既有 CHIP_8211 宏隔离，6229 编译路径保持原样。',
          },
          {
            id: 'CP-002', from_ccp: ['CCP-002'], ac_ids: ['AC-001'],
            module: 'pimc', file: 'src/fm/pimc/pimc_ipc.h', symbol: 'OmPimcIpcConflictCheck',
            change: '补充 ERR_IPC_CONFLICT 错误码宏与 OmPimcIpcConflictCheck 函数原型声明。',
            exception: '', compatibility: '',
          },
        ],
        state_contracts: [
          {
            resource: 'g_auiPimcIpcFlag[ch]',
            kind: 'shared_state',
            contexts: ['主控任务', 'IPC ACK 回调 / ISR', 'Stop / Reset 路径'],
            lifecycle: {
              init: '模块 Init 与系统 Reset 时全通道置 PIMC_IPC_IDLE (0)',
              acquire: 'PimcEnergyExit 在 g_stPimcLock 短临界区内确认 IDLE 后置位 BUSY',
              release: 'IPC ACK 回调中在短锁内清回 PIMC_IPC_IDLE',
              fault_cleanup: 'XhacSendIpc 同步返回非 0 时立即短锁回滚 IDLE；异步 500us 超时或 Reset 回调强清 IDLE',
            },
            concurrency_rule: '短锁占位：仅在检查与置位/回滚时持有 g_stPimcLock，必须先 spin_unlock 再调 XhacSendIpc；禁止持锁调用跨模块/阻塞接口，无嵌套锁。',
          },
        ],
        scope_guard: {
          allowed_paths: ['src/fm/pimc/pimc_exit.c', 'src/fm/pimc/pimc_ipc.h'],
          forbidden: ['禁止修改 xhac 模块及跨核 IPC 消息体定义', '禁止改动 6229 条件编译分支'],
          invariants: ['无冲突正常退出时返回值与 IPC 发送内容不变', '非法通道号优先返回 ERR_PARAM'],
        },
        dfx: [
          { aspect: 'concurrency', impact: '多任务与 ACK 回调并发读写通道标志位', mitigation: '统一由 g_stPimcLock 保护读写，且锁外发 IPC 彻底消除持锁死锁' },
          { aspect: 'compatibility', impact: '8211 与 6229 共用退出入口文件', mitigation: '以 CHIP_8211 宏隔离，6229 零行为变化' },
        ],
        test_plan: [
          { cp_id: 'CP-002', ac_ids: ['AC-001'], scenarios: ['冲突错误码兼容'], observation: '引用公共头文件编译并检查返回值为 ERR_IPC_CONFLICT。' },
          { cp_id: 'CP-001', ac_ids: ['AC-001', 'AC-002', 'AC-003'], scenarios: ['正常退出', '冲突态拦截', '同步发送失败回滚', '6229 回归兼容'], observation: '返回码、XhacSendIpc 调用次数、g_auiPimcIpcFlag 状态、冲突计数' },
        ],
        risks: ['异步 ACK 超时清零依赖既有 500us 定时器回调，需在 DT 中核对超时分支覆盖。'],
        revision_note: '',
      },
    },
    code: {
      status: 'done', version: 1, stale: false, stale_reason: '', started: 28000, ended: 44000, stage: '已完成', logs: ['创建开发分支 sdd/req-019-ipc-conflict', '更新文件 · pimc_ipc.h', '更新文件 · pimc_exit.c', '核验分支 Git Diff 与详设范围'], error: '', based_on: { spec_v: 1, design_v: 1 },
      data: {
        summary: '已在分支 sdd/req-019-ipc-conflict 按 CP-001/CP-002 完成短锁占位检查、失败回滚与头文件声明，改动完全落在详设白名单内。',
        cp_results: [
          { cp_id: 'CP-001', status: 'implemented', files: ['src/fm/pimc/pimc_exit.c'], note: '实现 8211 短锁检查占位、锁外调 XhacSendIpc 及同步失败回滚清零。' },
          { cp_id: 'CP-002', status: 'implemented', files: ['src/fm/pimc/pimc_ipc.h'], note: '新增 ERR_IPC_CONFLICT 定义与 OmPimcIpcConflictCheck 原型。' },
        ],
        checks: [{ command: 'clang -fsyntax-only src/fm/pimc/pimc_exit.c', status: 'passed', note: '零告警通过' }],
        notes: ['当前改动保留在分支工作区（未自动 commit），便于本地 IDE 复核。'],
        revision_note: '',
        git_facts: {
          branch: 'sdd/req-019-ipc-conflict',
          base_sha: '2d38f1a9c4b0e8d1a2c3d4e5f6a7b8c9d0e1f2a3',
          changed_files: [
            { path: 'src/fm/pimc/pimc_exit.c', status: 'M', added: 20, deleted: 1, in_scope: true },
            { path: 'src/fm/pimc/pimc_ipc.h', status: 'M', added: 3, deleted: 0, in_scope: true },
          ],
          out_of_scope_files: [],
          diff_file: 'changes.diff',
        },
      },
    },
    dt: {
      status: 'done', version: 1, stale: false, stale_reason: '', started: 44000, ended: 56000, stage: '已完成', logs: ['对照 AC、Final CP 与 changes.diff', '生成行为级 DT 用例与反向缺口检查'], error: '', based_on: { spec_v: 1, design_v: 1, code_v: 1 },
      data: {
        summary: '4 条用例关联了 3 项验收标准。同步失败回滚和 6229 兼容性已有用例，异步超时恢复仍需补充。',
        coverage: [
          { ac_id: 'AC-001', cp_ids: ['CP-001', 'CP-002'], case_ids: ['DT-001'], covered: true },
          { ac_id: 'AC-002', cp_ids: ['CP-001'], case_ids: ['DT-002'], covered: false },
          { ac_id: 'AC-003', cp_ids: ['CP-001'], case_ids: ['DT-003', 'DT-004'], covered: true },
        ],
        cases: [
          {
            id: 'DT-001', title: '8211 通道 BUSY 态拦截重复节能退出', kind: 'abnormal',
            ac_ids: ['AC-001'], cp_ids: ['CP-001', 'CP-002'],
            precondition: 'CHIP_8211；通道 0 标志位 g_auiPimcIpcFlag[0] = PIMC_IPC_BUSY，冲突计数 = 0。',
            trigger: '调用 PimcEnergyExit(0)。',
            before_behavior: '直接下发 XhacSendIpc(0, PIMC_CMD_EXIT)，产生重复 IPC。',
            expected_behavior: '短锁内检测冲突后解锁返回 ERR_IPC_CONFLICT，不调用 XhacSendIpc，原 BUSY 标志位保持不变。',
            observation: '返回值 == ERR_IPC_CONFLICT；XhacSendIpc 调用次数 == 0；g_auiPimcIpcFlag[0] == BUSY；冲突计数 == 1。',
          },
          {
            id: 'DT-002', title: 'XhacSendIpc 同步返回失败时自动回滚 BUSY 标志', kind: 'concurrency',
            ac_ids: ['AC-002'], cp_ids: ['CP-001'],
            precondition: 'CHIP_8211；通道 0 为 IDLE；打桩 XhacSendIpc 首次返回 ERR_IPC_BUS，二次返回 0。',
            trigger: '连续两次调用 PimcEnergyExit(0)。',
            before_behavior: '未维护 BUSY 占位状态，首次返回错误码。',
            expected_behavior: '首次失败后短锁回滚标志为 IDLE；第二次调用不被误判冲突，正常发送 IPC 并返回 0。',
            observation: '首次返回值 == ERR_IPC_BUS 且退出后 Flag == IDLE；二次返回值 == 0 且 XhacSendIpc 共调用 2 次。',
          },
          {
            id: 'DT-003', title: '8211 正常无冲突退出与解锁顺序验证', kind: 'normal',
            ac_ids: ['AC-003'], cp_ids: ['CP-001'],
            precondition: 'CHIP_8211；通道 0 为 IDLE；XhacSendIpc 桩函数校验进入时 g_stPimcLock 未被持有。',
            trigger: '调用 PimcEnergyExit(0)。',
            before_behavior: '直接发送 PIMC_CMD_EXIT 并返回 0。',
            expected_behavior: '先置 BUSY 并释放自旋锁，再调用 XhacSendIpc 发送 PIMC_CMD_EXIT，返回 0。',
            observation: '返回值 == 0；进入 XhacSendIpc 时锁状态 == unlocked 且 Flag == BUSY。',
          },
          {
            id: 'DT-004', title: '6229 平台保持原路径零行为变化', kind: 'chip_diff',
            ac_ids: ['AC-003'], cp_ids: ['CP-001'],
            precondition: '非 CHIP_8211（6229 构建）；通道 0 标志位任意值。',
            trigger: '调用 PimcEnergyExit(0)。',
            before_behavior: '校验通道号后直接调用 XhacSendIpc。',
            expected_behavior: '与修改前完全一致，不触发冲突拦截，不修改冲突计数。',
            observation: 'XhacSendIpc 调用次数 == 1；返回值透传自 XhacSendIpc。',
          },
        ],
        code_gaps: [],
        revision_note: '',
      },
    },
  },
  revisions: [],
  diff: sampleDiff,
}

/** Curated offline interaction for #sdd/example so Ask / Revise / Stale flows can be verified offline. */
function hasTimeoutTest(design: DesignData) {
  return design.test_plan.some(test => test.ac_ids.includes('AC-002') && test.scenarios.includes('ACK 超时后重试'))
}

// The offline example only checks its own prepared timeout case. Never call a CLI here.
export function reviewExample(run: SddRun): SddRun {
  const design = run.steps.design.data
  if (!design || !stepCurrent(run, 'design') || requiredStep(run, 'design')) return run
  const fixed = hasTimeoutTest(design)
  const next = structuredClone(run)
  next.current_step = 'design'
  next.updated = Date.now()
  next.design_review = {
    status: 'done', error: '', stage: '检视完成', attempt: 'example',
    based_on: { spec_v: run.steps.spec.version, design_v: run.steps.design.version },
    data: {
      decision: fixed ? 'PASS' : 'REWORK',
      summary: fixed ? '已补齐超时后恢复与重试的验证策略。' : '缺少 ACK 超时后再次退出的验证场景。',
      checks: {
        requirements: '同通道互斥和失败恢复分别由 AC-001、AC-002 约束，AC-003 保留兼容路径。',
        algorithm: '本次只调整 IPC 控制流，不涉及定点计算。',
        engineering: '短锁保护状态切换，跨模块发送发生在解锁之后。',
        verification: fixed ? '已指定 500 μs 前后状态和重试次数观测点。' : '现有策略覆盖同步失败，未验证异步超时。',
      },
      findings: fixed ? [] : [{
        area: 'verification', severity: 'blocker', ac_id: 'AC-002', cp_id: 'CP-001',
        evidence: 'AC-002 要求 ACK 超时后允许重试，CP-001 的测试策略只检查同步发送失败。',
        action: '补充 ACK 超时后重试场景，检查 500 μs 前后 BUSY / IDLE 状态和 IPC 发送次数。',
      }],
    },
  }
  next.status = fixed && STEPS.every(k => stepCurrent(next, k)) ? 'completed' : 'waiting'
  return next
}

export function applyExampleChat(run: SddRun, step: SddStep, mode: ChatMode, message: string): SddRun {
  const clean = message.trim()
  const now = Date.now()
  if (mode === 'ask') {
    const review = currentReview(run)?.data
    const answer = step === 'spec'
      ? `基于当前需求规格 v${run.steps.spec.version}：核心差分是「${run.steps.spec.data?.problem.delta}」。若需确认 OQ-001 的返回码约定，可切到「修订本步」直接回复结论。`
      : step === 'design' && review && /检视|阻断|超时|AC-002/.test(clean)
        ? review.summary + review.checks.verification
      : step === 'design'
        ? `关于详细设计 v${run.steps.design.version}：采用短锁占位模式（先释放 g_stPimcLock 再调用 XhacSendIpc），同步失败立即回滚 IDLE，避免持锁跨模块死锁。`
        : step === 'code'
          ? `分支 ${run.git.branch} 共修改 ${run.steps.code.data?.git_facts?.changed_files.length ?? 0} 个文件，均在 Scope Guard 白名单内，且保留在工作区未自动提交。`
          : run.steps.dt.data?.coverage.some(c => c.ac_id === 'AC-002' && c.covered)
            ? 'AC-002 已设计同步失败回滚与异步超时后重试用例，尚未实际执行。'
            : 'AC-002 还缺异步 ACK 超时恢复用例。DT-002 验证同步发送失败回滚，DT-003 检查进入 XhacSendIpc 时自旋锁是否已释放。'
    return {
      ...run,
      updated: now,
      revisions: [...run.revisions, { id: run.revisions.length + 1, step, mode, prompt: clean, answer, version_after: run.steps[step].version, at: now }],
    }
  }

  if (requiredStep(run, step)) return run
  const nextVer = run.steps[step].version + 1
  const next: SddRun = structuredClone(run)
  next.updated = now
  if (step === 'spec' && next.steps.spec.data) {
    next.steps.spec.data.open_questions = next.steps.spec.data.open_questions.map(q =>
      q.blocking && !q.resolution ? { ...q, resolution: clean } : q
    )
    next.steps.spec.data.quality_gate = 'PASS'
    next.steps.spec.data.quality_summary = '已按工程师答复闭环待澄清问题，可进入详细设计。'
    next.steps.spec.data.revision_note = `已记录决策「${clean.slice(0, 48)}」并更新质量判定为 PASS。`
    next.steps.spec.version = nextVer
    next.steps.spec.stale = false
    next.steps.spec.stale_reason = ''
  } else if (step === 'design' && next.steps.design.data) {
    const design = next.steps.design.data
    if (clean.includes('AC-002') && clean.includes('超时') && !hasTimeoutTest(design)) {
      design.test_plan.push({ cp_id: 'CP-001', ac_ids: ['AC-002'], scenarios: ['ACK 超时后重试'],
        observation: '屏蔽 ACK，500 μs 前保持 BUSY，超时回调后恢复 IDLE。再次退出只发送一次 IPC。' })
    } else design.risks.push(`修订补充：${clean}`)
    next.steps.design.data.revision_note = `已按意见更新详设（v${nextVer}）。`
    next.steps.design.version = nextVer
    next.steps.design.stale = false
    next.steps.design.stale_reason = ''
  } else if (step === 'code' && next.steps.code.data) {
    next.steps.code.data.notes = [...next.steps.code.data.notes, `v${nextVer} 修订记录：${clean}`]
    next.steps.code.data.revision_note = `已在分支 ${next.git.branch} 完成增量修订（v${nextVer}）。`
    next.steps.code.version = nextVer
    next.steps.code.stale = false
    next.steps.code.stale_reason = ''
  } else if (step === 'dt' && next.steps.dt.data) {
    const id = `DT-${String(next.steps.dt.data.cases.length + 1).padStart(3, '0')}`
    next.steps.dt.data.cases.push({
      id,
      title: `补充场景 · ${clean.slice(0, 26)}`,
      kind: 'boundary',
      ac_ids: ['AC-002'],
      cp_ids: ['CP-001'],
      precondition: '按修订要求构造边界前置条件。',
      trigger: clean,
      before_behavior: '未显式校验该边界分支。',
      expected_behavior: '按详设契约安全拦截并保持状态一致。',
      observation: '检查返回码与 g_auiPimcIpcFlag 一致性。',
    })
    next.steps.dt.data.coverage.find(c => c.ac_id === 'AC-002')?.case_ids.push(id)
    next.steps.dt.data.revision_note = `已新增行为用例 ${id}（v${nextVer}）。`
    next.steps.dt.version = nextVer
    next.steps.dt.stale = false
    next.steps.dt.stale_reason = ''
  }
  next.steps[step].based_on = dependencies(next, step)
  const answer = next.steps[step].data?.revision_note || `已更新至 v${nextVer}。`
  next.revisions.push({ id: next.revisions.length + 1, step, mode, prompt: clean, answer, version_after: nextVer, at: now })
  return markDownstreamStale(next, step)
}

export interface OutlineItem {
  id: string
  label: string
  alert?: boolean
}

export function stepOutline(run: SddRun, step: SddStep): OutlineItem[] {
  if (step === 'spec') {
    const d = run.steps.spec.data
    if (!d) return []
    const pending = d.open_questions.filter(q => !q.resolution.trim())
    const answered = d.open_questions.length - pending.length
    const rows: OutlineItem[] = []
    if (pending.length) rows.push({ id: 'sec-oq', label: `待确认 (${pending.length})`, alert: pending.some(q => q.blocking) })
    if (answered) rows.push({ id: 'sec-answers', label: `已确认的决策 (${answered})` })
    rows.push(
      { id: 'sec-delta', label: '行为变化' },
      { id: 'sec-raw', label: '原始需求' },
      ...(d.domain_requirements?.length ? [{ id: 'sec-domains', label: '领域需求' }] : []),
      { id: 'sec-ac', label: `验收标准 (${d.acceptance_criteria.length})` },
      { id: 'sec-scope', label: '改动范围' },
    )
    return rows
  }
  if (step === 'design') {
    const d = run.steps.design.data
    if (!d) return []
    const rows: OutlineItem[] = [
      ...(stepCurrent(run, 'design') && !requiredStep(run, 'design') ? [{ id: 'sec-review', label: '设计检视', alert: needsReview(run) }] : []),
      { id: 'sec-solution', label: '选定方案' },
      { id: 'sec-flow', label: '调用流程' },
    ]
    if (d.architecture?.length || d.data_structures?.length) rows.push({ id: 'sec-architecture', label: '模块与数据结构' })
    if (d.algorithms?.length) rows.push({ id: 'sec-algorithms', label: '核心算法' })
    if (d.state_contracts.length) {
      rows.push({ id: 'sec-lifecycle', label: '共享状态与并发约束' })
    }
    rows.push(
      { id: 'sec-cp', label: `修改点 (${d.final_cps.length})` },
      { id: 'sec-guard', label: '修改边界与验证策略' },
    )
    return rows
  }
  if (step === 'code') {
    const d = run.steps.code.data
    if (!d) return []
    const out = (d.git_facts?.out_of_scope_files.length ?? 0) > 0
    return [
      { id: 'sec-code-summary', label: '变更摘要', alert: out },
      { id: 'sec-files', label: `文件差异 (${d.git_facts?.changed_files.length ?? 0})`, alert: out },
      { id: 'sec-cp-check', label: '修改点核对' },
    ]
  }
  const d = run.steps.dt.data
  if (!d) return []
  return [
    { id: 'sec-dt-summary', label: '用例设计概览', alert: d.code_gaps.length > 0 },
    { id: 'sec-dt-cases', label: `行为用例 (${d.cases.length})` },
    { id: 'sec-dt-matrix', label: '验收覆盖矩阵' },
  ]
}

export function refreshExampleStep(run: SddRun, step: SddStep, accept = false): SddRun {
  const required = requiredStep(run, step)
  const spec = run.steps.spec
  const approve = accept && step === 'design' && stepCurrent(run, 'spec') && !specBlockReason(spec.data)
  if (required && !approve) return run
  const next: SddRun = structuredClone(run)
  const target = next.steps[step]
  const dt = next.steps.dt.data
  const design = next.steps.design.data
  if (step === 'dt' && dt && design && hasTimeoutTest(design) && !dt.cases.some(c => c.title === 'ACK 超时后重试')) {
    const id = 'DT-' + String(dt.cases.length + 1).padStart(3, '0')
    dt.cases.push({
      id, title: 'ACK 超时后重试', kind: 'boundary', ac_ids: ['AC-002'], cp_ids: ['CP-001'],
      precondition: '8211 通道空闲，发送节能退出请求成功，桩函数不返回 ACK。',
      trigger: '在 499 μs 触发重复退出，500 μs 超时回调完成后再次请求退出。',
      before_behavior: '重复请求可直接下发 IPC。',
      expected_behavior: '超时前拒绝重复下发，超时后回收占位并允许重试。',
      observation: '499 μs 为 BUSY 且累计发送 1 次，超时回调后为 IDLE，重试后累计发送 2 次。',
    })
    const coverage = dt.coverage.find(c => c.ac_id === 'AC-002')
    if (coverage) {
      coverage.case_ids.push(id)
      coverage.covered = true
    }
    dt.summary = dt.cases.length + ' 条用例覆盖 3 项验收标准，包含同步失败、异步 ACK 超时恢复和 6229 兼容性。尚未执行。'
  }
  if (approve) next.steps.design.assumptions_spec_v = spec.version
  target.based_on = dependencies(run, step)
  target.version += 1
  target.status = 'done'
  target.error = ''
  target.stale = false
  target.stale_reason = ''
  next.updated = Date.now()
  return markDownstreamStale(next, step)
}
