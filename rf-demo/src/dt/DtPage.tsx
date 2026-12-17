import { useMemo, useState, type FormEvent } from 'react'
import {
  ArrowLeft, ArrowUpRight, ChevronDown, ChevronRight, CircleAlert, CircleCheck,
  Copy, Cpu, Download, GitBranch, Play, RotateCcw, Search, ShieldAlert, ShieldCheck, Terminal,
} from 'lucide-react'
import type { WorkbenchTask } from '../data'
import { saveFile } from '../reports'
import { DtGateTrace } from './DtGateTrace'
import {
  CHIP_TARGETS, KIND_LABELS, STATUS_LABELS, SUITE_LABELS, VERDICT_LABELS,
  buildSimulatedReport, evaluateGate, loadDtReports, renderDtMarkdown, reproCommand,
  sampleBlockedDt, samplePassedDt, saveDtReports,
  type DtChipTarget, type DtGateReport, type DtSuite,
} from './model'
import './dt.css'

export function DtList({ reports, center = false }: { reports: DtGateReport[]; center?: boolean }) {
  const [all, setAll] = useState(false)
  if (!reports.length) return null
  const limit = center ? 3 : 5
  return <section className={'dt dt-list' + (center ? ' center' : '')}>
    <header>
      <h2>{center ? 'DT 门禁' : '最近的门禁执行'}</h2>
      {reports.length > limit && <button type="button" onClick={() => setAll(!all)}>{all ? '收起' : '查看全部 ' + reports.length}<ChevronDown size={13}/></button>}
    </header>
    {reports.slice(0, all ? undefined : limit).map(r => {
      const stats = evaluateGate(r.cases, r.coverage, r.rules, r.suites)
      return <a key={r.id} href={'#dt/' + r.id}>
        {r.verdict === 'PASS' ? <ShieldCheck size={16}/> : <ShieldAlert size={16}/>}
        <code>{r.task_id || r.id}</code>
        <span>
          {r.title}
          <small>{r.branch} · {r.chips.join(' / ')} · 分支覆盖 {stats.branchPct}%</small>
        </span>
        <span data-verdict={r.verdict}>
          {VERDICT_LABELS[r.verdict]} · {stats.passed}/{stats.total}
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
  reports: DtGateReport[]
  onLaunch: (report: DtGateReport) => void
}

function StartDt({ tasks, initial, reports, onLaunch }: StartProps) {
  const [ticket, setTicket] = useState(initial || tasks[2]?.id || '')
  const [suite, setSuite] = useState<DtSuite>('full')
  const [chipTarget, setChipTarget] = useState<DtChipTarget>('all')
  const [branch, setBranch] = useState(() => initial === 'ISS-048' || (!initial && tasks[2]?.id === 'ISS-048') ? 'fix/dpd-timeout' : 'feature/rf-dt-gate')
  const [simulateFail, setSimulateFail] = useState(false)

  const selectedTask = tasks.find(t => t.id === ticket)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!branch.trim()) return
    const id = 'dt-' + Date.now().toString(36)
    const report = buildSimulatedReport({
      id,
      branch: branch.trim(),
      suite,
      chipTarget,
      task: selectedTask,
      simulateFail,
    })
    onLaunch(report)
  }

  return <div className="dt dt-entry">
    <header className="workflow-lead">
      <div>
        <p>DT 门禁</p>
        <h1>每次合入，<strong>都有回归兜底<span>。</span></strong></h1>
      </div>
      <DtGateTrace/>
    </header>

    <form onSubmit={submit} className="dt-form">
      <label className="dt-branch-input">
        <GitBranch size={18}/>
        <input type="text" aria-label="测试分支或提交" value={branch}
          onChange={e => setBranch(e.target.value)}
          placeholder="输入待检分支、提交或用例范围，例如 fix/dpd-timeout…"/>
      </label>

      <div className="dt-form-tools">
        <label className="dt-select">
          {SUITE_LABELS[suite]}
          <ChevronDown size={13}/>
          <select aria-label="DT 套件范围" value={suite} onChange={e => setSuite(e.target.value as DtSuite)}>
            {(Object.keys(SUITE_LABELS) as DtSuite[]).map(k =>
              <option key={k} value={k}>{SUITE_LABELS[k]}</option>)}
          </select>
        </label>

        <label className="dt-select">
          <Cpu size={13}/>
          {CHIP_TARGETS[chipTarget].label}
          <ChevronDown size={13}/>
          <select aria-label="目标芯片平台" value={chipTarget} onChange={e => setChipTarget(e.target.value as DtChipTarget)}>
            {(Object.keys(CHIP_TARGETS) as DtChipTarget[]).map(k =>
              <option key={k} value={k}>{CHIP_TARGETS[k].label}</option>)}
          </select>
        </label>

        <label className="dt-select">
          {ticket || '关联工单'}
          <ChevronDown size={13}/>
          <select aria-label="关联工单" value={ticket} onChange={e => {
            const next = e.target.value
            setTicket(next)
            if (next === 'ISS-048') setBranch('fix/dpd-timeout')
            else if (next === 'REQ-019') setBranch('feat/pimc-ipc-conflict')
            else if (next === 'REQ-012') setBranch('feat/gan-100m-dpd')
          }}>
            <option value="">不关联工单</option>
            {tasks.map(t => <option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
          </select>
        </label>

        <label className="dt-check">
          <input type="checkbox" checked={simulateFail} onChange={e => setSimulateFail(e.target.checked)}/>
          模拟阻断失败
        </label>

        <button type="submit" className="dt-cta" disabled={!branch.trim()}>
          <Play size={13}/>启动门禁
        </button>
      </div>
    </form>

    <p className="dt-hint">
      <CircleCheck size={14}/>
      独立 DT 门禁工作台（模拟执行模式）· 聚焦失败阻断、套件汇总与覆盖率红线，不平铺冗长通过清单 · 已预留本机门禁 API 接入位
    </p>

    <DtList reports={reports}/>

    <section className="dt-example">
      <h2>示例门禁报告</h2>
      <a href="#dt/example">
        <ShieldAlert size={16}/><code>{sampleBlockedDt.task_id}</code>
        <span>
          <strong>{sampleBlockedDt.title}</strong>
          <small>{sampleBlockedDt.branch} · 5 个套件 72 条用例 · 1 项阻断失败 · 分支覆盖 72.5%（红线 75%）</small>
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
  copy: (v: string, msg?: string) => void
  visit: (page: 'review' | 'graphify', taskId: string) => void
}

function DtReportView({ report, demo, demoPassed, onToggleDemoState, onRerun, copy, visit }: ReportProps) {
  const stats = useMemo(() => evaluateGate(report.cases, report.coverage, report.rules, report.suites), [report])
  const failedCases = useMemo(() => report.cases.filter(c => c.status === 'failed'), [report.cases])
  const skippedCases = useMemo(() => report.cases.filter(c => c.status === 'skipped'), [report.cases])
  const failedRules = useMemo(() => report.rules.filter(r => !r.passed), [report.rules])

  const [tab, setTab] = useState<'blockers' | 'suites' | 'logs'>(
    () => (failedCases.length || failedRules.length ? 'blockers' : 'suites'),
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

  const blocked = report.verdict !== 'PASS'

  return <div className="dt dt-detail">
    <div className="dt-toolbar">
      <a href="#dt"><ArrowLeft size={15}/>全部门禁</a>
      <span>{demo ? '离线示例' : '模拟执行'}</span>
      {demo ? <button type="button" onClick={onToggleDemoState}>
        <RotateCcw size={13}/>{demoPassed ? '切回阻断示例' : '预览修复后通过态'}
      </button> : <button type="button" onClick={onRerun}><RotateCcw size={13}/>重新执行</button>}
      <details className="dt-menu">
        <summary><Download size={14}/>导出<ChevronDown size={12}/></summary>
        <div>
          <button type="button" onClick={() => saveFile('DT门禁报告.md', renderDtMarkdown(report))}>DT门禁报告.md</button>
          <button type="button" onClick={() => saveFile('dt-summary.json', JSON.stringify(report, null, 2))}>dt-summary.json</button>
        </div>
      </details>
    </div>

    <header className="dt-hero">
      <div className="dt-hero-main">
        <div className="dt-kicker">
          {blocked ? <ShieldAlert size={15}/> : <ShieldCheck size={15}/>}
          <span>{report.project}</span>
          <code>{report.branch} @ {report.commit_sha.slice(0, 8)}</code>
          {report.task_id && <code>{report.task_id}</code>}
          <span>{report.chips.join(' / ')}</span>
        </div>
        <h1>{report.title}</h1>
        <p className="dt-verdict">
          <strong data-verdict={report.verdict}>{VERDICT_LABELS[report.verdict]}</strong>
          {report.summary}
        </p>
      </div>

      <dl className="dt-metrics">
        <div>
          <dt>用例通过</dt>
          <dd data-bad={stats.failed > 0 || undefined}>{stats.passed}<small> / {stats.total}</small></dd>
          <span className="dt-metric-sub" data-bad={stats.failed > 0 || undefined}>
            {stats.failed > 0 ? `${stats.failed} 失败` : '零失败'}{stats.skipped > 0 ? ` · ${stats.skipped} 跳过` : ''}
          </span>
        </div>
        <div>
          <dt>增量行覆盖</dt>
          <dd data-bad={stats.linePct < 85 || undefined}>{stats.linePct}%</dd>
          <span className="dt-metric-sub">红线 ≥ 85%</span>
        </div>
        <div>
          <dt>增量分支覆盖</dt>
          <dd data-bad={stats.branchPct < 75 || undefined}>{stats.branchPct}%</dd>
          <span className="dt-metric-sub" data-bad={stats.branchPct < 75 || undefined}>
            {stats.branchPct < 75 ? '低于 75% 红线' : '红线 ≥ 75%'}
          </span>
        </div>
        <div>
          <dt>执行耗时</dt>
          <dd>{(report.duration_ms / 1000).toFixed(1)}<small>s</small></dd>
          <span className="dt-metric-sub">{report.suites.length} 个套件</span>
        </div>
      </dl>
    </header>

    <div className="dt-tabs" role="tablist" aria-label="门禁视图">
      <button type="button" role="tab" aria-selected={tab === 'blockers'} onClick={() => setTab('blockers')}>
        阻断与异常 <b>{failedCases.length + failedRules.length}</b>
      </button>
      <button type="button" role="tab" aria-selected={tab === 'suites'} onClick={() => setTab('suites')}>
        套件与覆盖率 <b>{report.suites.length}</b>
      </button>
      <button type="button" role="tab" aria-selected={tab === 'logs'} onClick={() => setTab('logs')}>
        执行日志 <b>{report.logs.length}</b>
      </button>
    </div>

    {tab === 'blockers' && <section className="dt-panel">
      {!failedCases.length && !failedRules.length ? <div className="dt-pass-box">
        <CircleCheck size={18}/>
        <div>
          <strong>无阻断项，全部门禁红线已满足</strong>
          <p>{report.suites.length} 个套件共 {stats.passed} 条执行用例全部通过，增量行覆盖 {stats.linePct}%、分支覆盖 {stats.branchPct}%，可继续推进合入或单板验证。</p>
        </div>
      </div> : <>
        {failedCases.map(c => {
          const hasCovGap = report.coverage.some(f => f.file === c.file && f.missing_branches.length > 0)
          return <article key={c.id} className="dt-failure">
            <div className="dt-failure-head">
              <span className="dt-badge-bad">失败阻断</span>
              <code>{c.id}</code>
              <h2>{c.title}</h2>
              <button type="button" className="dt-path-btn" onClick={() => copy(`${c.file}:${c.line}`, '已复制文件位置')}>
                <code>{c.file}:{c.line}</code><Copy size={12}/>
              </button>
            </div>
            <p className="dt-failure-meta">
              套件 {c.suite} · 芯片 {c.chip} · 耗时 {c.duration_ms}ms
              {c.ac_ids.length > 0 && ` · 验收 ${c.ac_ids.join(', ')}`}
            </p>
            <div className="dt-diff-grid">
              <div><small>预期行为（Expected）</small><p>{c.expected}</p></div>
              <div className="actual"><small>实际结果（Actual）</small><p>{c.actual}</p></div>
            </div>
            <dl className="dt-kv">
              <dt>前置条件</dt><dd>{c.precondition}</dd>
              <dt>触发序列</dt><dd>{c.trigger}</dd>
              <dt>断言条件</dt><dd><code>{c.observation}</code></dd>
            </dl>
            {c.log_excerpt && <pre className="dt-excerpt">{c.log_excerpt}</pre>}
            <div className="dt-failure-actions">
              <button type="button" className="primary" onClick={() => copy(reproCommand(report, c), '已复制单用例复现命令')}>
                <Terminal size={13}/>复制单测复现命令
              </button>
              {hasCovGap && <button type="button" onClick={() => setTab('suites')}>查看缺失分支</button>}
              <button type="button" onClick={() => visit('review', report.task_id)}>前往 Review 核对<ArrowUpRight size={13}/></button>
              <button type="button" onClick={() => visit('graphify', report.task_id)}>查 Graphify 影响面<ArrowUpRight size={13}/></button>
            </div>
          </article>
        })}

        {failedRules.filter(r => r.id !== 'R1').length > 0 && <div className="dt-sec">
          <h3>其他未达标门禁规则</h3>
          <div className="dt-rule-list">
            {failedRules.filter(r => r.id !== 'R1').map(r => <div key={r.id} className="dt-rule-row bad">
              <code>{r.id}</code>
              <div><strong>{r.label}</strong><p>{r.note}</p></div>
              <span className="dt-rule-val">{r.actual} <small>门限 {r.threshold}</small></span>
            </div>)}
          </div>
        </div>}
      </>}

      {skippedCases.length > 0 && <div className="dt-sec">
        <h3>按策略跳过的用例（留痕 · {stats.skipped} 条）</h3>
        <div className="dt-rule-list">
          {skippedCases.map(c => <div key={c.id} className="dt-rule-row">
            <code>{c.id}</code>
            <div><strong>{c.title}</strong><p>{c.trigger}</p></div>
            <span className="dt-rule-val">{c.chip}<small>{c.suite}</small></span>
          </div>)}
        </div>
      </div>}
    </section>}

    {tab === 'suites' && <section className="dt-panel">
      <div className="dt-sec">
        <div className="dt-sec-bar">
          <div>
            <h3>套件执行汇总</h3>
            <p className="dt-sec-sub">按模块套件聚合统计，默认折叠全部通过的常规用例；点击套件可按需查看失败或关键代表用例。</p>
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
                      <code>{c.file}:{c.line}</code>
                      <button type="button" className="dt-ghost" onClick={() => copy(reproCommand(report, c), '已复制单用例复现命令')}>
                        <Terminal size={12}/>复现命令
                      </button>
                    </div>
                  </div>)}
                </div>}
                {hiddenPassed > 0 && <p className="dt-folded-note">
                  其余 {hiddenPassed} 条常规通过用例已折叠（完整明细请通过右上角导出 <code>dt-summary.json</code> 查阅）。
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
          {report.rules.map(r => <div key={r.id} className={'dt-rule-row' + (r.passed ? '' : ' bad')}>
            <code>{r.id}</code>
            <div><strong>{r.label}</strong><p>{r.note}</p></div>
            <span className="dt-rule-val">{r.actual} <small>门限 {r.threshold}</small></span>
            <span className="dt-rule-state" data-ok={r.passed}>{r.passed ? '通过' : r.blocking ? '阻断' : '告警'}</span>
          </div>)}
        </div>
      </div>

      <div className="dt-sec">
        <h3>变更文件增量覆盖率</h3>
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
  id: string
  tasks: WorkbenchTask[]
  initial: string
  copy: (v: string, msg?: string) => void
  visit: (page: 'review' | 'graphify', taskId: string) => void
  reports?: DtGateReport[]
  onSaveReports?: (next: DtGateReport[]) => void
}

export function DtPage({ id, tasks, initial, copy, visit, reports: externalReports, onSaveReports }: PageProps) {
  const [localReports, setLocalReports] = useState<DtGateReport[]>(loadDtReports)
  const [demoPassed, setDemoPassed] = useState(false)
  const reports = externalReports ?? localReports

  function launch(report: DtGateReport) {
    const next = [report, ...reports]
    if (onSaveReports) onSaveReports(next)
    else setLocalReports(next)
    saveDtReports(next)
    location.hash = 'dt/' + report.id
  }

  if (!id) {
    return <StartDt tasks={tasks} initial={initial} reports={reports} onLaunch={launch}/>
  }

  const demo = id === 'example'
  const report = demo ? (demoPassed ? samplePassedDt : sampleBlockedDt) : reports.find(r => r.id === id)
  if (!report) {
    return <div className="dt dt-entry">
      <a href="#dt" className="dt-ghost"><ArrowLeft size={15}/>全部门禁</a>
      <p className="dt-hint">找不到这次 DT 门禁报告，可能已在本地清理。</p>
    </div>
  }

  return <DtReportView
    key={report.id + '-' + String(demoPassed)}
    report={report}
    demo={demo}
    demoPassed={demoPassed}
    onToggleDemoState={() => setDemoPassed(!demoPassed)}
    onRerun={() => launch(buildSimulatedReport({
      id: 'dt-' + Date.now().toString(36),
      branch: report.branch,
      suite: report.suite,
      chipTarget: report.chips.length === 1 ? (report.chips[0] as DtChipTarget) : 'all',
      task: tasks.find(t => t.id === report.task_id),
      simulateFail: report.verdict === 'BLOCK',
    }))}
    copy={copy}
    visit={visit}
  />
}
