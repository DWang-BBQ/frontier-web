import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, ChevronRight, CircleAlert, CircleCheck,
  Copy, Download, FolderGit2, GitBranch, Hash, LoaderCircle, RotateCcw, Search, ShieldAlert, ShieldCheck, Square, Terminal,
} from 'lucide-react'
import type { WorkbenchTask } from '../data'
import { saveFile } from '../reports'
import { LaunchComposer } from '../ComposerFrame'
import { DtGateTrace } from './DtGateTrace'
import { dtRerun, type DtService, type DtRunSummary, type DtSnapshot } from './api'
import {
  KIND_LABELS, STATUS_LABELS, SUITE_LABELS, VERDICT_LABELS,
  caseLocation, dtRevision, evaluateGate, isLegacyPass, loadDtReports, renderDtMarkdown, reproCommand, ruleOutcome,
  sampleBlockedDt, samplePassedDt, saveDtReports,
  type DtCaseResult, type DtGateReport,
} from './model'
import '../development.css'
import './dt.css'

export function DtList({ reports, center = false }: { reports: DtGateReport[]; center?: boolean }) {
  const [all, setAll] = useState(false)
  if (!reports.length) return null
  const limit = center ? 3 : 5
  return <section className={'dt dt-list' + (center ? ' center' : '')}>
    <header>
      <h2>{center ? 'DT 门禁' : '最近的门禁报告'}</h2>
      {reports.length > limit && <button type="button" onClick={() => setAll(!all)}>{all ? '收起' : '查看全部 ' + reports.length}<ChevronDown size={13}/></button>}
    </header>
    {reports.slice(0, all ? undefined : limit).map(r => {
      const stats = evaluateGate(r.cases, r.coverage, r.rules, r.suites)
      const legacy = isLegacyPass(r)
      return <a key={r.id} href={'#dt/' + r.id}>
        {!legacy && r.verdict === 'PASS' ? <ShieldCheck size={16}/> : <ShieldAlert size={16}/>}
        <code>{r.task_id || r.id}</code>
        <span>
          {r.title}
          <small>{r.project} · {dtRevision(r)} · {r.chips.join(' / ')} · {r.coverage.length ? `分支覆盖 ${stats.branchPct}%` : '覆盖率未采集'}</small>
        </span>
        <span data-verdict={legacy ? undefined : r.verdict}>
          {legacy ? '旧版未核验' : VERDICT_LABELS[r.verdict]} · {stats.passed}/{stats.total}
        </span>
        <time>{new Date(r.started).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
        <ChevronRight size={15}/>
      </a>
    })}
  </section>
}

interface StartProps {
  tasks: WorkbenchTask[]
  initial: string
  projects: DtSnapshot['projects']
  project: string
  onSelectProject: (next: string) => void
  online: boolean
  loading: boolean
  reports: DtGateReport[]
  activeRuns: DtRunSummary[]
  onLaunch: (input: { project: string; branch: string; task_id: string }) => Promise<void>
  launching: boolean
  launchError: string
}

function StartDt({
  tasks, initial, projects, project, onSelectProject, online, loading,
  reports, activeRuns, onLaunch, launching, launchError,
}: StartProps) {
  const [ticket, setTicket] = useState(initial)
  const [branch, setBranch] = useState('')

  const selectedTask = tasks.find(t => t.id === ticket)
  const projectEntries = Object.entries(projects)
  const selectedRemote = project ? projects[project] : undefined
  const canLaunch = Boolean(online && branch.trim() && !launching && selectedRemote?.available && !selectedRemote.busy)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!canLaunch) return
    await onLaunch({ project, branch: branch.trim(), task_id: selectedTask?.id || '' })
  }

  const hintText = loading ? '正在连接本地 DT 服务…' : !online
    ? '未连接本地 bridge 服务，请先启动 python -m bridge.service（可先查看下方示例门禁报告）。'
    : !selectedRemote?.available
      ? '当前 review.local.json 尚未配置远端 Linux DT 环境（dt.<project>），可先查看下方示例门禁报告。'
      : selectedRemote.busy ? '该远端工作区已有 DT 在执行，请等待完成后重试。'
      : `在 ${selectedRemote.host} 清理构建目录并执行 taihang_test。请填远端当前分支或完整提交 SHA，工作台不会切换分支。`

  return <div className="dt rf-launch-page">
    <header className="workflow-lead">
      <div>
        <p>DT 门禁</p>
        <h1>有了边界，<strong>探索更安心<span>。</span></strong></h1>
      </div>
      <DtGateTrace/>
    </header>

    <form onSubmit={submit} className="rf-launch">
      <LaunchComposer icon={<GitBranch size={18}/>} action={launching ? '执行中…' : '执行 DT'} disabled={!canLaunch}>
        <input type="text" aria-label="测试分支或提交" value={branch}
          onChange={e => setBranch(e.target.value)}
          placeholder="输入远端当前分支或 40 位提交 SHA"/>
      </LaunchComposer>
      {launchError && <p className="dt-hint bad-text">{launchError}</p>}
      <div className="rf-launch-tools">
        <label className="rf-option">
          <FolderGit2 size={15}/>{project || '未配置 DT 项目'}
          <ChevronDown size={13}/>
          <select aria-label="DT 项目" value={project} onChange={e => onSelectProject(e.target.value)} disabled={!projectEntries.length}>
            {!projectEntries.length && <option value="">未检测到项目</option>}
            {projectEntries.map(([name, info]) =>
              <option key={name} value={name}>{name}{info.available ? '' : '（未配置远端 DT）'}</option>)}
          </select>
        </label>

        <label className="rf-option">
          <Hash size={15}/>{ticket || '关联 PR / DTS'}
          <ChevronDown size={13}/>
          <select aria-label="关联 PR / DTS" value={ticket} onChange={e => setTicket(e.target.value)}>
            <option value="">不关联</option>
            {tasks.map(t => <option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
          </select>
        </label>
      </div>
    </form>

    <p className="dt-hint">
      {online && selectedRemote?.available && !selectedRemote.busy ? <CircleCheck size={14}/> : <CircleAlert size={14}/>}
      {hintText}
    </p>

    {activeRuns.length > 0 && <section className="dt dt-list">
      <header><h2>远端执行记录</h2></header>
      {activeRuns.map(run => <a key={run.id} href={'#dt/' + run.id}>
        {run.status === 'running' ? <LoaderCircle size={16}/> : <CircleAlert size={16}/>}
        <code>{run.task_id || run.id}</code>
        <span>
          {run.branch} · {run.project}
          <small>{run.error || run.stage}</small>
        </span>
        <span data-verdict={run.status === 'failed' ? 'BLOCK' : undefined}>
          {run.status === 'running' ? '执行中' : run.status === 'cancelled' ? '已停止' : run.status === 'completed' ? '等待同步' : '执行失败'}
        </span>
        <time>{new Date(run.started).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
        <ChevronRight size={15}/>
      </a>)}
    </section>}

    <DtList reports={reports}/>

    <section className="dt-example">
      <h2>示例门禁报告</h2>
      <a href="#dt/example">
        <ShieldAlert size={16}/><code>{sampleBlockedDt.task_id}</code>
        <span>
          <strong>{sampleBlockedDt.title}</strong>
          <small>{sampleBlockedDt.branch} · 1 条用例失败 · 分支覆盖 72.5%</small>
        </span>
        <span>查看示例<ArrowUpRight size={15}/></span>
      </a>
    </section>
  </div>
}

interface ReportProps {
  report: DtGateReport
  demo: boolean
  demoPassed: boolean
  onToggleDemoState: () => void
  onRerun: () => void
  rerunHint: string
  launchError: string
  copy: (v: string, msg?: string) => void
  visit: (page: 'review' | 'graphify', taskId: string) => void
}

function Behavior({ item, side }: { item: DtCaseResult; side: 'expected' | 'actual' }) {
  const detail = item.comparison?.[side]
  return <div>
    <small>{side === 'expected' ? '预期' : '实际'}</small>
    {detail && <code>{detail.state}</code>}
    <p>{detail?.description ?? item[side]}</p>
  </div>
}

function CaseEvidence({ log }: { log: string }) {
  const diagnostic = log.match(/\[([\d:.]+)\] \[DIAG\] (\w+\(\)) call_count = (\d+) \(expected (\d+)\)/)
  return <details className="dt-proof">
    <summary>
      {diagnostic && <>
        <time>{diagnostic[1]}</time><code>{diagnostic[2]}</code>
        <span>调用次数 <b>{diagnostic[3]}</b>　预期 {diagnostic[4]} 次</span>
      </>}
      <span>查看日志 <ChevronDown size={13}/></span>
    </summary>
    <pre>{log}</pre>
  </details>
}

function FailedCase({ item, initial, report, copy, visit, onCoverage }: Pick<ReportProps, 'report' | 'copy' | 'visit'> & {
  item: DtCaseResult; initial: boolean; onCoverage: () => void
}) {
  const [open, setOpen] = useState(initial)
  const [steps, setSteps] = useState(false)
  const location = caseLocation(item)
  const command = reproCommand(report, item)
  const hasGap = report.coverage.some(f => f.file === item.file && f.missing_branches.length > 0)
  return <article className="dt-failure">
    <div className="dt-failure-head">
      <button type="button" className="dt-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>用例失败 <code>{item.id}</code></span>
        <strong>{item.title}</strong>
        <ChevronDown size={14}/>
      </button>
      {location && <button type="button" className="dt-path-btn" title="复制文件位置" onClick={() => copy(location, '已复制文件位置')}>
        <code>{location}</code><Copy size={12}/>
      </button>}
    </div>
    {open && <div className="dt-failure-body">
      <div className="dt-failure-meta">
        <code>{item.suite}</code><span>芯片 {item.chip}</span>
        {item.ac_ids.length > 0 && <span>验收 {item.ac_ids.join(', ')}</span>}
        <span>{item.duration_ms} ms</span>
      </div>
      <div className="dt-diff-grid">
        <Behavior item={item} side="expected"/>
        <ArrowRight size={22} strokeWidth={1.4}/>
        <Behavior item={item} side="actual"/>
      </div>
      {item.log_excerpt && <CaseEvidence log={item.log_excerpt}/>}
      <div className="dt-failure-actions">
        {command && <button type="button" className="primary" onClick={() => copy(command, '已复制单用例复现命令')}>
          <Terminal size={14}/>复制复现命令
        </button>}
        <button type="button" aria-expanded={steps} onClick={() => setSteps(!steps)}>测试步骤<ChevronDown size={13}/></button>
        {report.id === 'example'
          ? <a href="#graphify/example">查看影响范围<ArrowUpRight size={13}/></a>
          : <button type="button" onClick={() => visit('graphify', report.task_id)}>打开 Graphify<ArrowUpRight size={13}/></button>}
        <button type="button" onClick={() => visit('review', report.task_id)}>打开 Review<ArrowUpRight size={13}/></button>
      </div>
      {steps && <dl className="dt-kv">
        <dt>前置条件</dt><dd>{item.precondition}</dd>
        <dt>触发序列</dt><dd>{item.trigger}</dd>
        {item.comparison && <><dt>预期行为</dt><dd>{item.expected}</dd><dt>实际结果</dt><dd>{item.actual}</dd></>}
        <dt>断言条件</dt><dd><code>{item.observation}</code></dd>
        {hasGap && <><dt>覆盖率</dt><dd><button type="button" onClick={onCoverage}>查看缺失分支<ArrowUpRight size={13}/></button></dd></>}
      </dl>}
    </div>}
  </article>
}

function DtReportView({ report, demo, demoPassed, onToggleDemoState, onRerun, rerunHint, launchError, copy, visit }: ReportProps) {
  const stats = useMemo(() => evaluateGate(report.cases, report.coverage, report.rules, report.suites), [report])
  const failedCases = useMemo(() => report.cases.filter(c => c.status === 'failed'), [report.cases])
  const skippedCases = useMemo(() => report.cases.filter(c => c.status === 'skipped'), [report.cases])
  const coverageSection = useRef<HTMLDivElement>(null)

  const [tab, setTab] = useState<'blockers' | 'suites' | 'logs'>(
    () => (stats.blockingReasons.length || report.verdict === 'ERROR' ? 'blockers' : 'suites'),
  )
  const [openSuite, setOpenSuite] = useState(() => report.suites.find(s => s.failed > 0)?.id ?? '')
  const [suiteQuery, setSuiteQuery] = useState('')
  const [logLevel, setLogLevel] = useState<'ALL' | 'WARN' | 'ERROR'>('ALL')
  const [logQuery, setLogQuery] = useState('')

  const visibleSuites = useMemo(() => {
    const q = suiteQuery.trim().toLowerCase()
    if (!q) return report.suites
    return report.suites.filter(s =>
      [s.id, s.label, s.module, ...s.chips].join(' ').toLowerCase().includes(q) ||
      report.cases.some(c => c.suite === s.id && [c.id, c.title, c.file].join(' ').toLowerCase().includes(q)),
    )
  }, [report.suites, report.cases, suiteQuery])

  const visibleLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase()
    return report.logs.filter(l =>
      (logLevel === 'ALL' || l.level === logLevel) &&
      (!q || [l.stage, l.message, l.time].join(' ').toLowerCase().includes(q)),
    )
  }, [report.logs, logLevel, logQuery])

  const legacy = isLegacyPass(report)
  const blocked = legacy || report.verdict !== 'PASS'
  function showCoverage() {
    setTab('suites')
    requestAnimationFrame(() => coverageSection.current?.scrollIntoView({ block: 'start' }))
  }

  return <div className="dt dt-detail">
    <div className="dt-toolbar">
      <a href="#dt"><ArrowLeft size={15}/>全部门禁</a>
      <span>{demo ? '离线示例' : '远端 DT'}</span>
      {demo ? <button type="button" onClick={onToggleDemoState}>
        <RotateCcw size={13}/>{demoPassed ? '查看阻断示例' : '查看修复后'}
      </button> : <button type="button" disabled={!!rerunHint} onClick={onRerun}><RotateCcw size={13}/>重新执行</button>}
      <details className="dt-menu">
        <summary><Download size={14}/>导出<ChevronDown size={12}/></summary>
        <div>
          <button type="button" onClick={() => saveFile('DT门禁报告.md', renderDtMarkdown(report))}>DT门禁报告.md</button>
          <button type="button" onClick={() => saveFile('dt-summary.json', JSON.stringify(report, null, 2))}>dt-summary.json</button>
        </div>
      </details>
    </div>

    {!demo && (rerunHint || launchError) && <p className="dt-rerun-hint" role="status">{rerunHint || launchError}</p>}
    <header className="dt-hero" data-verdict={legacy ? undefined : report.verdict}>
      <div className="dt-hero-main">
        <div className="dt-kicker" title={report.title}>
          {blocked ? <ShieldAlert size={15}/> : <ShieldCheck size={15}/>}
          <span>{report.project}</span>
          <code title={report.commit_sha}>{dtRevision(report)}</code>
          {report.task_id && <code>{report.task_id}</code>}
        </div>
        <h1>{legacy ? '旧版报告待核验' : report.verdict === 'BLOCK' ? '暂缓合入' : VERDICT_LABELS[report.verdict]}<span>。</span></h1>
        <p>{legacy ? '旧版报告未核验退出码，请重新执行后再判断。' : report.summary}</p>
      </div>
      <dl className="dt-metrics">
        <div><dt>用例通过</dt><dd>{stats.passed}<small> / {stats.total}</small></dd></div>
        <div><dt>分支覆盖</dt><dd data-bad={stats.blockingRules.some(r => r.id === 'R3')}>
          {report.coverage.length ? <>{stats.branchPct}<small>%</small></> : <small>未采集</small>}
        </dd></div>
        <div><dt>执行耗时</dt><dd>{(report.duration_ms / 1000).toFixed(1)}<small> s</small></dd></div>
      </dl>
    </header>

    <div className="dev-bar">
      <div className="dev-tabs" role="group" aria-label="门禁视图">
        <button type="button" aria-pressed={tab === 'blockers'} onClick={() => setTab('blockers')}>
          阻断原因 <small>{stats.blockingReasons.length}</small>
        </button>
        <button type="button" aria-pressed={tab === 'suites'} onClick={() => setTab('suites')}>
          套件与覆盖率 <small>{report.suites.length}</small>
        </button>
        <button type="button" aria-pressed={tab === 'logs'} onClick={() => setTab('logs')}>
          执行日志 <small>{report.logs.length}</small>
        </button>
      </div>
      <div className="dt-totals">{report.chips.join(' / ')}<span>{stats.failed} 失败 · {stats.skipped} 跳过</span></div>
    </div>

    {tab === 'blockers' && <section className="dt-panel">
      {!blocked && !stats.blockingReasons.length && <p className="dt-pass-box">
        <CircleCheck size={17}/>
        {report.coverage.length
          ? `所有阻断规则均已通过，增量行覆盖 ${stats.linePct}%，分支覆盖 ${stats.branchPct}%。`
          : `已执行的 ${stats.passed} 条用例通过，${stats.skipped} 条跳过。覆盖率未采集。`}
      </p>}
      {report.verdict === 'ERROR' && <p className="dt-empty">执行异常，请查看执行日志。</p>}
      {!stats.passed && !stats.failed && <p className="dt-empty">未执行任何用例，无法放行。</p>}
      {failedCases.map((c, i) => <FailedCase key={c.id} item={c} initial={i === 0}
        report={report} copy={copy} visit={visit} onCoverage={showCoverage}/>)}
      {stats.failed > failedCases.length && <p className="dt-empty">另有 {stats.failed - failedCases.length} 条失败用例未提供明细。</p>}
      {stats.blockingRules.map(r => {
        const coverage = r.id === 'R2' || r.id === 'R3'
        const threshold = r.threshold.replace(/^≥\s*/, '').replace(/\.0%$/, '%')
        return <details className="dt-failure" key={r.id}>
          <summary className="dt-toggle">
            <span>{coverage ? '覆盖不足' : '规则阻断'} <code>{r.id}</code></span>
            <strong>{r.label}{coverage ? '低于 ' + threshold + ' 的门限' : '未达标'}</strong>
            <small>{r.actual} / {threshold}</small><ChevronDown size={14}/>
          </summary>
          <div className="dt-failure-body dt-rule-detail">
            {r.note}
            {coverage && <button type="button" onClick={showCoverage}>查看缺失分支<ArrowUpRight size={13}/></button>}
          </div>
        </details>
      })}
      {stats.skipped > 0 && <details className="dt-skips">
        <summary><ChevronDown size={13}/>按策略跳过的用例 <code>{stats.skipped}</code></summary>
        {skippedCases.map(c => <div key={c.id} className="dt-rule-row">
          <code>{c.id}</code>
          <div><strong>{c.title}</strong><p>{c.trigger}</p></div>
          <span className="dt-rule-val">{c.chip}<small>{c.suite}</small></span>
        </div>)}
        {stats.skipped > skippedCases.length && <p className="dt-sec-sub">另有 {stats.skipped - skippedCases.length} 条跳过用例仅提供了套件统计。</p>}
      </details>}
    </section>}

    {tab === 'suites' && <section className="dt-panel">
      <div className="dt-sec">
        <div className="dt-sec-bar">
          <div>
            <h3>套件执行汇总</h3>
            <p className="dt-sec-sub">{report.title.includes(SUITE_LABELS[report.suite]) ? report.title : report.title + ' · ' + SUITE_LABELS[report.suite]}</p>
          </div>
          <label className="dt-search dt-search-sm">
            <Search size={14}/>
            <input type="search" aria-label="筛选套件或用例" value={suiteQuery} onChange={e => setSuiteQuery(e.target.value)}
              placeholder="搜套件、模块或用例编号…"/>
          </label>
        </div>

        <div className="dt-acc">
          {visibleSuites.map(s => {
            const expanded = openSuite === s.id
            const suiteTotal = s.passed + s.failed + s.skipped
            const status = s.failed > 0 ? 'failed' : s.passed === 0 && s.skipped > 0 ? 'skipped' : 'passed'
            const suiteCases = report.cases.filter(c => c.suite === s.id)
            const hiddenPassed = Math.max(0, s.passed - suiteCases.filter(c => c.status === 'passed').length)
            return <article key={s.id} className="dt-acc-item" data-status={status}>
              <button type="button" className="dt-acc-btn dt-suite-btn" aria-expanded={expanded}
                onClick={() => setOpenSuite(expanded ? '' : s.id)}>
                <span className="dt-dot" data-status={status}/>
                <code>{s.id}</code>
                <span className="dt-acc-title">
                  {s.label}
                  <small>{s.module}</small>
                </span>
                <span className="dt-suite-counts" data-bad={s.failed > 0 || undefined}>
                  {s.failed > 0 ? `${s.failed} 失败 · ${s.passed}/${suiteTotal} 通过`
                    : s.passed > 0 ? `${s.passed}/${suiteTotal} 通过`
                    : `${s.skipped} 跳过`}
                </span>
                <span className="dt-acc-meta">{s.chips.join('/')} · {(s.duration_ms / 1000).toFixed(2)}s</span>
                <ChevronDown size={15}/>
              </button>
              {expanded && <div className="dt-acc-body">
                {suiteCases.length > 0 && <div className="dt-mini-cases">
                  {suiteCases.map(c => <div key={c.id} className="dt-mini-case" data-status={c.status}>
                    <div className="dt-mini-head">
                      <span className="dt-dot" data-status={c.status}/>
                      <code>{c.id}</code>
                      <strong>{c.title}</strong>
                      <small>{KIND_LABELS[c.kind]} · {STATUS_LABELS[c.status]} · {c.duration_ms}ms</small>
                    </div>
                    <p>{c.status === 'failed' ? c.actual : c.expected}</p>
                    <div className="dt-mini-foot">
                      <code>{caseLocation(c) || '未提供源码位置'}</code>
                      {reproCommand(report, c) && <button type="button" className="dt-ghost" onClick={() => copy(reproCommand(report, c), '已复制单用例复现命令')}>
                        <Terminal size={12}/>复现命令
                      </button>}
                    </div>
                  </div>)}
                </div>}
                {hiddenPassed > 0 && <p className="dt-folded-note">
                  其余 {hiddenPassed} 条通过用例仅提供了汇总数据。
                </p>}
              </div>}
            </article>
          })}
          {!visibleSuites.length && <p className="dt-empty">没有匹配的套件或用例。</p>}
        </div>
      </div>

      <div className="dt-sec">
        <h3>门禁规则清单</h3>
        <div className="dt-rule-list">
          {report.rules.map(r => <div key={r.id} className={'dt-rule-row' + (r.passed === false ? ' bad' : '')}>
            <code>{r.id}</code>
            <div><strong>{r.label}</strong><p>{r.note}</p></div>
            <span className="dt-rule-val">{r.actual} <small>门限 {r.threshold}</small></span>
            <span className="dt-rule-state" data-ok={ruleOutcome(r) === '未评估' ? undefined : r.passed}>{ruleOutcome(r)}</span>
          </div>)}
        </div>
      </div>

      <div ref={coverageSection} className="dt-sec">
        <h3>变更文件增量覆盖率</h3>
        {!report.coverage.length && <p className="dt-empty">本次未采集增量覆盖率，未参与门禁判定。</p>}
        <div className="dt-cov-list">
          {report.coverage.map(f => {
            const linePct = f.lines_total ? Math.round((f.lines_hit / f.lines_total) * 1000) / 10 : 0
            const branchPct = f.branches_total ? Math.round((f.branches_hit / f.branches_total) * 1000) / 10 : 0
            const lineMiss = linePct < 85
            const branchMiss = branchPct < f.threshold_branch
            return <div key={f.file} className="dt-cov-row">
              <div className="dt-cov-head">
                <code>{f.file}</code>
                <span className={lineMiss ? 'bad-text' : undefined}>行 {f.lines_hit}/{f.lines_total} (<strong>{linePct}%</strong>)</span>
                <span className={branchMiss ? 'bad-text' : undefined}>分支 {f.branches_hit}/{f.branches_total} (<strong>{branchPct}%</strong>)</span>
              </div>
              <div className="dt-cov-bars">
                <div className="dt-bar-wrap">
                  <small>行覆盖 · 门限 85%</small>
                  <div className={'dt-bar' + (lineMiss ? ' bad' : '')}>
                    <i style={{ width: `${linePct}%` }}/>
                    <em style={{ left: '85%' }} title="行覆盖红线 85%"/>
                  </div>
                </div>
                <div className="dt-bar-wrap">
                  <small>分支覆盖 · 门限 {f.threshold_branch}%</small>
                  <div className={'dt-bar' + (branchMiss ? ' bad' : '')}>
                    <i style={{ width: `${branchPct}%` }}/>
                    <em style={{ left: `${f.threshold_branch}%` }} title={`分支覆盖红线 ${f.threshold_branch}%`}/>
                  </div>
                </div>
              </div>
              {f.missing_branches.length > 0 && <ul className="dt-cov-gaps">
                {f.missing_branches.map((gap, i) => <li key={i}><CircleAlert size={13}/>{gap}</li>)}
              </ul>}
            </div>
          })}
        </div>
      </div>
    </section>}

    {tab === 'logs' && <section className="dt-panel">
      <div className="dt-filters">
        <div className="dt-seg" role="group" aria-label="日志级别">
          {(['ALL', 'WARN', 'ERROR'] as const).map(lv => <button key={lv} type="button"
            aria-pressed={logLevel === lv} onClick={() => setLogLevel(lv)}>{lv === 'ALL' ? '全部' : lv}</button>)}
        </div>
        <label className="dt-search">
          <Search size={14}/>
          <input type="search" aria-label="搜索执行日志" value={logQuery} onChange={e => setLogQuery(e.target.value)}
            placeholder="搜索阶段、套件名或错误信息…"/>
        </label>
      </div>

      <div className="dt-logs">
        {visibleLogs.map((l, i) => <div key={i} className="dt-log-row">
          <time>{l.time}</time>
          <strong data-level={l.level}>{l.level}</strong>
          <span className="dt-log-stage">{l.stage}</span>
          <span>{l.message}</span>
        </div>)}
        {!visibleLogs.length && <p className="dt-empty">没有匹配的日志记录。</p>}
      </div>
    </section>}
  </div>
}

interface PageProps {
  dt: DtService
  id: string
  tasks: WorkbenchTask[]
  initial: string
  copy: (v: string, msg?: string) => void
  visit: (page: 'review' | 'graphify', taskId: string) => void
  reports?: DtGateReport[]
  onSaveReports?: (next: DtGateReport[]) => void
}

function mergeReports(server: DtGateReport[], local: DtGateReport[]) {
  const reports = new Map(server.map(report => [report.id, report]))
  for (const report of local) if (!reports.has(report.id)) reports.set(report.id, report)
  return [...reports.values()].sort((a, b) => b.started - a.started)
}

export function DtPage({ dt, id, tasks, initial, copy, visit, reports: externalReports, onSaveReports }: PageProps) {
  const [serverReports, setServerReports] = useState<DtGateReport[]>([])
  const [chosenProject, setChosenProject] = useState('')
  const [syncError, setSyncError] = useState('')
  const [launching, setLaunching] = useState(false)
  const [launchError, setLaunchError] = useState('')
  const [localReports, setLocalReports] = useState<DtGateReport[]>(loadDtReports)
  const [demoPassed, setDemoPassed] = useState(false)
  const baseReports = externalReports ?? localReports
  const baseReportsRef = useRef(baseReports)
  useEffect(() => { baseReportsRef.current = baseReports }, [baseReports])

  const { data: dtData, detail: dtDetail } = dt
  const reports = useMemo(() => mergeReports(serverReports, baseReports), [serverReports, baseReports])
  const projects = useMemo(() => dtData?.projects ?? {}, [dtData])
  const project = useMemo(() => {
    if (chosenProject && Object.hasOwn(projects, chosenProject)) return chosenProject
    const entries = Object.entries(projects)
    return entries.find(([, remote]) => remote.available)?.[0] ?? entries[0]?.[0] ?? ''
  }, [chosenProject, projects])

  const activeRuns = useMemo(() => {
    const knownIds = new Set(reports.map(r => r.id))
    return (dtData?.runs ?? []).filter(run => !knownIds.has(run.id))
  }, [dtData, reports])

  // A review may link to a report outside the recent snapshot.
  const [direct, setDirect] = useState<{ id: string; report?: DtGateReport; error?: string }>()
  const outsideRecent = id && id !== 'example' && dt.online && dtData && !dtData.runs.some(r => r.id === id)
  useEffect(() => {
    if (!outsideRecent) return
    let active = true
    dtDetail(id).then(run => {
      if (active) setDirect({ id, report: run.report ?? undefined, error: run.error || run.stage })
    }).catch(err => {
      if (active) setDirect({ id, error: err.message })
    })
    return () => { active = false }
  }, [outsideRecent, id, dtDetail])

  useEffect(() => {
    if (!dtData) return
    const known = new Set(serverReports.map(report => report.id))
    const targets = dtData.runs.filter(run =>
      run.status === 'completed' && run.stats?.verdict && !known.has(run.id)
    )
    if (!targets.length) return
    let cancelled = false
    void (async () => {
      try {
        const details = await Promise.all(targets.map(run => dtDetail(run.id)))
        const next = details.map(detail => detail.report).filter((report): report is DtGateReport => Boolean(report))
        if (!cancelled && next.length) {
          setSyncError('')
          setServerReports(prev => mergeReports(next, prev))
          const merged = mergeReports(next, baseReportsRef.current)
          if (onSaveReports) onSaveReports(merged)
          else setLocalReports(merged)
          saveDtReports(merged)
        }
      } catch {
        if (!cancelled) setSyncError('同步远端 DT 结果失败。')
      }
    })()
    return () => { cancelled = true }
  }, [dtData, dtDetail, serverReports, onSaveReports])

  async function launch(input: { project: string; branch: string; task_id: string }) {
    if (!input.project || !projects[input.project]?.available) {
      setLaunchError('本地 DT 服务尚未配置该项目的远端 Linux 环境。')
      return
    }
    setLaunching(true)
    setLaunchError('')
    try {
      await dt.launch(input)
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : 'DT 启动失败。')
    } finally {
      setLaunching(false)
    }
  }

  if (!id) {
    return <StartDt
      key={initial}
      tasks={tasks}
      initial={initial}
      projects={projects}
      project={project}
      onSelectProject={setChosenProject}
      online={dt.online}
      loading={dt.loading}
      onLaunch={launch}
      reports={reports}
      activeRuns={activeRuns}
      launching={launching}
      launchError={launchError || syncError}
    />
  }

  const demo = id === 'example'
  const run = dt.data?.runs.find(item => item.id === id)
  const selected = outsideRecent && direct?.id === id ? direct : undefined
  const report = demo ? (demoPassed ? samplePassedDt : sampleBlockedDt) : selected?.report ?? reports.find(r => r.id === id)
  if (!report) {
    if (run) {
      return <div className="dt rf-launch-page">
        <a href="#dt" className="dt-ghost"><ArrowLeft size={15}/>全部门禁</a>
        <p className="dt-hint">
          {run.status === 'running' ? `正在${run.stage}…` : run.error || 'DT 执行已结束，正在同步报告。'}
        </p>
        <div className="dt-failure-actions">
          <button type="button" onClick={() => void dt.refresh()}><RotateCcw size={14}/>刷新状态</button>
          {run.status === 'running' && <button type="button" onClick={() => void dt.cancel(run.id)}><Square size={13}/>停止执行</button>}
        </div>
      </div>
    }
    return <div className="dt rf-launch-page">
      <a href="#dt" className="dt-ghost"><ArrowLeft size={15}/>全部门禁</a>
      <p className="dt-hint">{dt.loading || (outsideRecent && !selected) ? '正在读取 DT 门禁报告…'
        : selected?.error || '找不到这次 DT 门禁报告，可能已在本地清理。'}</p>
    </div>
  }

  const rerun = dtRerun(report, projects)
  const rerunHint = dt.loading ? '正在核对原项目配置…'
    : !dt.online ? '本地 DT 服务未连接，暂时无法重跑。'
    : launching ? '正在启动 DT…' : rerun.hint

  return <DtReportView
    key={report.id + '-' + String(demoPassed)}
    report={report}
    demo={demo}
    demoPassed={demoPassed}
    onToggleDemoState={() => setDemoPassed(!demoPassed)}
    rerunHint={rerunHint}
    launchError={launchError}
    onRerun={() => { if (!rerunHint && rerun.input) void launch(rerun.input) }}
    copy={copy}
    visit={visit}
  />
}
