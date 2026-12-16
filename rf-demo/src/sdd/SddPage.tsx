import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, ChevronRight,
  CircleAlert, CircleCheck, CodeXml, Copy, Download, GitBranch,
  LoaderCircle, MessageSquare, RefreshCw, RotateCcw, SlidersHorizontal, Square,
} from 'lucide-react'
import type { WorkbenchTask } from '../data'
import { saveFile } from '../reports'
import { useClock } from '../useClock'
import {
  QUALITY_LABELS, RUN_STATES, STEPS, STEP_META, applyExampleChat, blockingQuestions, nextStep,
  refreshExampleStep, renderMarkdown, sampleRun, stepOutline,
  type ChatMode, type GitMode, type SddRun, type SddRunSummary, type SddStep,
} from './model'
import { loadExampleSdd, portable, resetExampleSdd, saveExampleSdd, sddApi, sddRequest, type SddService } from './api'
import { StepContent } from './StepContent'
import { AgentDrawer } from './AgentDrawer'
import { SddTrace } from './SddTrace'
import './sdd.css'

export function SddList({ runs, center = false }: { runs: SddRunSummary[]; center?: boolean }) {
  const [all, setAll] = useState(false)
  if (!runs.length) return null
  const limit = center ? 3 : 5
  return <section className={'sdd sdd-list' + (center ? ' center' : '')}>
    <header>
      <h2>{center ? 'SDD 开发（Codex）' : 'RECENT SDD'}</h2>
      {runs.length > limit && <button type="button" onClick={() => setAll(!all)}>{all ? '收起' : '查看全部 ' + runs.length}<ChevronDown size={13}/></button>}
    </header>
    {runs.slice(0, all ? undefined : limit).map(run => <a key={run.id} href={'#sdd/' + run.id}>
      <CodeXml size={16}/>
      <code>{run.task_id || `${run.completed_steps}/4`}</code>
      <span>{run.title}<small>{run.project} · {STEP_META[run.current_step].label}{run.branch ? ' · ' + run.branch : ''}</small></span>
      <span>{RUN_STATES[run.status]}{run.stage && run.status === 'running' ? ' · ' + run.stage : ''}</span>
      <time>{new Date(run.started).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
      <ChevronRight size={15}/>
    </a>)}
  </section>
}

function StartSdd({ service: s, tasks, initial }: { service: SddService; tasks: WorkbenchTask[]; initial: string }) {
  const projects = Object.keys(s.data?.projects ?? {})
  const [selectedProject, setProject] = useState('')
  const [ticket, setTicket] = useState(initial)
  const initialTaskObj = tasks.find(t => t.id === initial)
  const [requirement, setRequirement] = useState(initialTaskObj ? `${initialTaskObj.title}\n${initialTaskObj.spec}` : '')
  const [baseBranch, setBaseBranch] = useState('')
  const [gitMode, setGitMode] = useState<GitMode>('repo')
  const [showOpts, setShowOpts] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const project = selectedProject && projects.includes(selectedProject) ? selectedProject : (projects[0] ?? '')
  const projInfo = project ? s.data?.projects[project] : undefined
  const blocked = portable ? '单文件版仅供离线体验。真实 Codex SDD 请从本机服务打开工作台。'
    : s.loading ? '正在连接本机服务…'
    : !s.online ? '未连接本机 SDD 服务。'
    : !projects.length ? '请先在 review.local.json 中配置本机项目。'
    : !s.data?.git ? '本机服务找不到 git。'
    : !s.data?.codex ? '本机服务找不到 codex CLI。' : ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!requirement.trim() || !project || blocked || busy) return
    setBusy(true); setError('')
    try {
      await s.create({
        project,
        requirement: requirement.trim(),
        task_id: ticket,
        base_branch: baseBranch.trim(),
        branch: '',
        git_mode: gitMode,
      })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="sdd sdd-entry">
    <header className="sdd-entry-head">
      <div>
        <p className="sdd-eyebrow">Spec-Driven Development</p>
        <h1>先定规格，再落代码<span>。</span></h1>
      </div>
      <SddTrace step={0}/>
    </header>

    <form onSubmit={submit} className="sdd-form">
      <textarea aria-label="需求描述" value={requirement}
        onChange={e => { setRequirement(e.target.value); setError('') }}
        placeholder="输入 AR / 需求描述，由 Codex 依次完成规格拆解、详细设计、分支代码变更与 DT 行为用例…"/>
      <div className="sdd-form-tools">
        <label className="sdd-select">
          <img src="/frontier.svg" alt=""/>
          {project || '选择项目'}
          <ChevronDown size={13}/>
          <select aria-label="目标项目" value={project} onChange={e => setProject(e.target.value)}>
            {!project && <option value="" disabled>未配置本地项目</option>}
            {projects.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>

        <label className="sdd-select">
          {ticket || '关联工单'}
          <ChevronDown size={13}/>
          <select aria-label="关联工单" value={ticket} onChange={e => {
            const id = e.target.value
            setTicket(id)
            const picked = tasks.find(t => t.id === id)
            if (picked && !requirement.trim()) setRequirement(`${picked.title}\n${picked.spec}`)
          }}>
            <option value="">不关联工单</option>
            {tasks.map(t => <option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
          </select>
        </label>

        <button type="button" className="sdd-select" aria-expanded={showOpts} onClick={() => setShowOpts(!showOpts)}>
          <SlidersHorizontal size={13}/>
          {gitMode === 'worktree' ? 'worktree' : baseBranch.trim() || '分支选项'}
        </button>

        <button className="sdd-cta" disabled={!!blocked || !project || !requirement.trim() || busy}>
          {busy ? '启动中' : '开始拆解'}
          {busy ? <LoaderCircle size={14} className="sdd-spin"/> : <ArrowRight size={14}/>}
        </button>
      </div>

      {showOpts && <div className="sdd-adv">
        <label>基线分支 <input type="text" aria-label="基线分支" value={baseBranch}
          onChange={e => setBaseBranch(e.target.value)}
          placeholder={projInfo?.base_branch || '默认当前分支'}/></label>
        <label className="sdd-check">
          <input type="checkbox" checked={gitMode === 'worktree'} onChange={e => setGitMode(e.target.checked ? 'worktree' : 'repo')}/>
          使用独立 worktree（不切换主仓）
        </label>
      </div>}
    </form>

    {projInfo && <p className="sdd-hint">
      <CircleCheck size={14}/>
      Codex 已就绪 · {projInfo.has_feature_dir ? `已发现 ${projInfo.feature_dir}/ 特性知识库` : '将只读检索仓库源码'}
    </p>}
    {error && <p className="sdd-error" role="alert"><CircleAlert size={14}/>{error}</p>}
    {blocked && <div className="sdd-hint">
      <span className="sdd-dot"/>{blocked}
      {!portable && !s.loading && <button type="button" onClick={s.refresh}>重新连接</button>}
    </div>}

    <SddList runs={s.data?.runs ?? []}/>

    <section className="sdd-example">
      <h2>EXAMPLE FLOW</h2>
      <a href="#sdd/example">
        <CodeXml size={16}/><code>{sampleRun.task_id}</code>
        <span>
          <strong>{sampleRun.title}</strong>
          <small>{sampleRun.project}　·　需求规格 → 详细设计（含生命周期防死锁）→ 分支变更 → DT 行为用例</small>
        </span>
        <span>查看示例<ArrowUpRight size={15}/></span>
      </a>
    </section>

    {blocked && <details className="sdd-help">
      <summary>如何连接本机 Codex 服务？</summary>
      <p>复用 rf-demo 下的 <code>review.local.json</code>（配置 <code>projects.*.repo_path</code>，默认探测 <code>docs/feature</code>）。确保本机已登录 <code>codex</code> 与 <code>git</code>，运行 <code>python -m bridge.service</code> 后打开 <code>http://127.0.0.1:8765/#sdd</code>。</p>
    </details>}
  </div>
}

function StepProgress({ run, step, online, onCancel }: { run: SddRun; step: SddStep; online: boolean; onCancel: () => Promise<void> }) {
  const entry = run.steps[step]
  const now = useClock(entry.status === 'running')
  const elapsed = entry.started ? Math.max(0, Math.floor((now - entry.started) / 1000)) : 0
  const [stopping, setStopping] = useState(false)
  const [err, setErr] = useState('')

  return <section className="sdd-progress">
    <h2>
      <LoaderCircle size={16} className="sdd-spin"/>
      {STEP_META[step].agent} · {entry.stage || '执行中'}
      <code>{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</code>
    </h2>
    <p>{online ? 'Codex 正在本机运行，可离开此页或从运行中心追踪。' : '本地服务连接中断，正在重试…'}</p>
    {entry.logs.length > 0 && <ol>{entry.logs.map((line, i) => <li key={i}>{line}</li>)}</ol>}
    {err && <p role="alert" className="sdd-error">{err}</p>}
    <button type="button" className="sdd-ghost" disabled={stopping || !online} onClick={async () => {
      setStopping(true); setErr('')
      try { await onCancel() }
      catch (e) { setErr((e as Error).message); setStopping(false) }
    }}><Square size={12}/>停止执行</button>
  </section>
}

function railStatus(run: SddRun, step: SddStep): { tone: 'ok' | 'warn' | 'bad' | 'live'; title: string; lead: string } {
  const entry = run.steps[step]
  if (entry.status === 'running') return { tone: 'live', title: '执行中', lead: entry.stage || 'Codex 正在分析上下文…' }
  if (entry.status === 'failed') return { tone: 'bad', title: '执行失败', lead: entry.error || '请检查本机 Codex 日志后重试。' }
  if (!entry.data) return { tone: 'warn', title: '待启动', lead: `等待 ${STEP_META[step].agent} 生成 ${STEP_META[step].file}。` }
  if (step === 'spec') {
    const d = run.steps.spec.data!
    return {
      tone: d.quality_gate === 'PASS' ? 'ok' : d.quality_gate === 'CLARIFY' ? 'warn' : 'bad',
      title: `${d.quality_gate} · ${QUALITY_LABELS[d.quality_gate]}`,
      lead: d.quality_summary,
    }
  }
  if (step === 'design') {
    const d = run.steps.design.data!
    return { tone: 'ok', title: `${d.final_cps.length} 个 Final CP`, lead: d.design_goal }
  }
  if (step === 'code') {
    const d = run.steps.code.data!
    const out = d.git_facts?.out_of_scope_files.length ?? 0
    return {
      tone: out > 0 ? 'bad' : 'ok',
      title: out > 0 ? `${out} 个文件越界` : `${d.git_facts?.changed_files.length ?? 0} 个改动文件`,
      lead: `分支 ${d.git_facts?.branch || run.git.branch} · 工作区未自动提交 · ${out > 0 ? `存在 ${out} 个详设范围外改动` : '改动全部落在详设白名单内'}`,
    }
  }
  const d = run.steps.dt.data!
  const covered = d.coverage.filter(c => c.covered).length
  return {
    tone: d.code_gaps.length ? 'warn' : 'ok',
    title: `${d.cases.length} 条行为用例`,
    lead: `覆盖 ${covered}/${d.coverage.length} 条验收项 · 纯行为级用例设计文档${d.code_gaps.length ? ` · 发现 ${d.code_gaps.length} 处代码缺口` : ''}`,
  }
}

interface PageProps {
  service: SddService
  id: string
  tasks: WorkbenchTask[]
  initial: string
  copy: (value: string, msg?: string) => void
}

export function SddPage({ service: s, id, tasks, initial, copy }: PageProps) {
  const demo = id === 'example'
  const [run, setRun] = useState<SddRun | null>(() => demo ? loadExampleSdd() : null)
  const [activeStep, setActiveStep] = useState<SddStep>('spec')
  const [rawMd, setRawMd] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [focusSec, setFocusSec] = useState('')
  const [spotlight, setSpotlight] = useState('')
  const [reviseTarget, setReviseTarget] = useState({ seq: 0, scope: '', prefill: '' })
  const [chatBusy, setChatBusy] = useState(false)
  const [chatError, setChatError] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [confirmKind, setConfirmKind] = useState<'' | 'assumptions' | 'branch'>('')
  const [branchDraft, setBranchDraft] = useState(() => demo ? loadExampleSdd().git.branch : '')
  const [modeDraft, setModeDraft] = useState<GitMode>(() => demo ? loadExampleSdd().git.mode : 'repo')
  const canvasRef = useRef<HTMLDivElement>(null)

  const summaryUpdated = s.data?.runs.find(r => r.id === id)?.updated

  const reload = useCallback(async () => {
    if (!id || demo) return
    try {
      const detail = await sddRequest<SddRun>('/' + id)
      setRun(detail)
      setBranchDraft(prev => prev || detail.git.branch)
      setModeDraft(detail.git.mode)
    } catch (err) {
      setActionError((err as Error).message)
    }
  }, [id, demo])

  useEffect(() => {
    if (!id || demo) return
    queueMicrotask(() => void reload())
  }, [id, demo, summaryUpdated, reload])

  // Lightweight scrollspy synced to the center reading sheet.
  useEffect(() => {
    const scroller = canvasRef.current
    if (!scroller || rawMd) return
    const onScroll = () => {
      const nodes = scroller.querySelectorAll<HTMLElement>('.sdd-sec[id]')
      let hit = nodes[0]?.id ?? ''
      const top = scroller.getBoundingClientRect().top + 110
      for (const el of nodes) {
        if (el.getBoundingClientRect().top <= top) hit = el.id
      }
      if (hit) setFocusSec(hit)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [activeStep, rawMd, run?.updated])

  if (!id) return <StartSdd service={s} tasks={tasks} initial={initial}/>

  if (!run) {
    return <div className="sdd sdd-entry">
      <a href="#sdd" className="sdd-ghost"><ArrowLeft size={15}/>全部 SDD</a>
      <p className="sdd-hint">{actionError || (s.loading ? '正在读取 SDD 记录…' : !s.online ? '请连接本机 SDD 服务。' : '找不到这次 SDD 运行。')}</p>
    </div>
  }

  const meta = STEP_META[activeStep]
  const current = run.steps[activeStep]
  const next = nextStep(activeStep)
  const blockers = activeStep === 'spec' ? blockingQuestions(run.steps.spec.data) : []
  const anyRunning = STEPS.some(k => run.steps[k].status === 'running')
  const stepTurns = run.revisions.filter(r => r.step === activeStep)
  const outline = stepOutline(run, activeStep)
  const activeAnchor = outline.some(o => o.id === focusSec) ? focusSec : (outline[0]?.id ?? '')
  const stat = railStatus(run, activeStep)

  function updateDemo(nextRun: SddRun) {
    saveExampleSdd(nextRun)
    setRun(nextRun)
  }

  function switchStep(k: SddStep) {
    setActiveStep(k)
    setRawMd(false)
    setActionError('')
    setConfirmKind('')
    setSpotlight('')
    setFocusSec('')
    canvasRef.current?.scrollTo({ top: 0 })
  }

  function jumpToSection(secId: string) {
    setRawMd(false)
    setFocusSec(secId)
    requestAnimationFrame(() => {
      canvasRef.current?.querySelector<HTMLElement>('#' + secId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  function handleTrace(targetStep: SddStep, itemId: string) {
    setActiveStep(targetStep)
    setRawMd(false)
    setSpotlight(itemId)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        canvasRef.current?.querySelector<HTMLElement>('#item-' + CSS.escape(itemId))?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
    })
  }

  function openScopedRevise(scope: string, prefill = '') {
    setReviseTarget(prev => ({ seq: prev.seq + 1, scope, prefill }))
    setDrawerOpen(true)
  }

  async function triggerStep(target: SddStep, opts: { accept_assumptions?: boolean } = {}) {
    if (!run) return
    setActionError(''); setConfirmKind('')
    if (demo) {
      updateDemo(refreshExampleStep(run, target))
      switchStep(target)
      return
    }
    setActionBusy(true)
    try {
      const body = target === 'code' && !run.git.branch_created
        ? { git_mode: modeDraft, branch: branchDraft.trim() || run.git.branch }
        : opts
      const updated = await s.runStep(run.id, target, body)
      setRun(updated)
      switchStep(target)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setActionBusy(false)
    }
  }

  async function sendChat(mode: ChatMode, message: string) {
    if (!run) return
    setChatError('')
    setReviseTarget(prev => ({ ...prev, scope: '', prefill: '' }))
    if (demo) {
      updateDemo(applyExampleChat(run, activeStep, mode, message))
      return
    }
    setChatBusy(true)
    try {
      await s.chatStep(run.id, activeStep, mode, message)
      await reload()
    } catch (err) {
      setChatError((err as Error).message)
    } finally {
      setChatBusy(false)
    }
  }

  const nextLabel = next === 'design' ? '确认规格，进入详设'
    : next === 'code' ? (run.git.branch_created ? '更新分支代码' : '确认详设，开分支')
    : next === 'dt' ? '确认变更，设计 DT' : ''

  return <div className="sdd sdd-studio">
    <header className="sdd-axis">
      <a href="#sdd"><ArrowLeft size={14}/>全部 SDD</a>

      <nav className="sdd-axis-steps" aria-label="SDD 四阶段">
        {STEPS.map((k, idx) => {
          const entry = run.steps[k]
          const prevReady = idx === 0 || run.steps[STEPS[idx - 1]].status === 'done'
          const dot = entry.status === 'running' ? 'running'
            : entry.status === 'failed' ? 'failed'
            : entry.stale ? 'stale'
            : entry.status === 'done' ? 'done' : ''
          return <button key={k} type="button" aria-pressed={activeStep === k}
            disabled={!prevReady && entry.status === 'pending'}
            onClick={() => switchStep(k)}>
            <b>0{idx + 1}</b>{STEP_META[k].label}<i className="sdd-step-dot" data-state={dot || undefined}/>
          </button>
        })}
      </nav>

      <div className="sdd-axis-right">
        {run.git.branch_created && <button type="button" onClick={() => copy(run.git.branch, '已复制分支名')}>
          <GitBranch size={13}/><code>{run.git.branch}</code><Copy size={11}/>
        </button>}
        {current.data && <button type="button" aria-pressed={rawMd} onClick={() => setRawMd(!rawMd)}>
          {rawMd ? '排版' : '原文'}
        </button>}
        {demo ? <>
          <button type="button" onClick={() => { setRun(resetExampleSdd()); setActionError(''); setChatError(''); setConfirmKind('') }}>
            <RotateCcw size={12}/>重置
          </button>
          <details>
            <summary><Download size={13}/>下载<ChevronDown size={11}/></summary>
            <div>
              {STEPS.map(k => <a key={k} href="#sdd/example" onClick={e => { e.preventDefault(); saveFile(STEP_META[k].file, renderMarkdown(run, k)) }}>{STEP_META[k].file}</a>)}
              <a href="#sdd/example" onClick={e => { e.preventDefault(); saveFile('sdd.json', JSON.stringify(run, null, 2)) }}>sdd.json</a>
            </div>
          </details>
        </> : run.files.length > 0 && <details>
          <summary><Download size={13}/>下载<ChevronDown size={11}/></summary>
          <div>{run.files.map(name => <a key={name} href={`${sddApi}/${run.id}/files/${encodeURIComponent(name)}`} download>{name}</a>)}</div>
        </details>}
      </div>
    </header>

    <div className={'sdd-workspace' + (drawerOpen ? ' with-drawer' : '')}>
      <aside className="sdd-rail" aria-label="当前阶段大纲与操作">
        <div className="sdd-rail-head">
          <div className="sdd-rail-id">
            <span>{run.task_id || run.project}</span>
            <span>{current.version > 0 ? `V${current.version}` : '—'}</span>
          </div>
          <div className="sdd-rail-status" data-tone={stat.tone}>{stat.title}</div>
          <div className="sdd-rail-meta">
            <span>{run.project}</span>
            <span>{run.git.base_branch}@{run.git.base_sha.slice(0, 7)}</span>
            {run.pre_knowledge.available && <span>{run.pre_knowledge.dir}/</span>}
          </div>
        </div>

        <nav className="sdd-rail-nav" aria-label="章节索引">
          <div className="sdd-rail-label">INDEX · 0{meta.index}</div>
          {outline.map(item => <button key={item.id} type="button"
            aria-current={!rawMd && activeAnchor === item.id ? 'true' : undefined}
            onClick={() => jumpToSection(item.id)}>
            <b>{item.index}</b>{item.label}
            {item.alert && <i className="sdd-rail-alert" aria-label="重点关注"/>}
          </button>)}
          {!outline.length && <span className="sdd-rail-meta">等待生成本步产物</span>}
        </nav>

        <div className="sdd-rail-foot">
          {current.data && (next ? <button type="button" className="sdd-cta" disabled={anyRunning || actionBusy} onClick={() => {
            if (activeStep === 'spec' && blockers.length > 0) { setConfirmKind('assumptions'); canvasRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); return }
            if (activeStep === 'design' && !run.git.branch_created && !demo) { setConfirmKind('branch'); canvasRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); return }
            void triggerStep(next)
          }}>
            {actionBusy ? <LoaderCircle size={14} className="sdd-spin"/> : null}
            {nextLabel}
            {!actionBusy && <ArrowRight size={14}/>}
          </button> : <a className="sdd-cta" href="#review">前往 Code Review<ArrowUpRight size={14}/></a>)}

          {current.data && <div className="sdd-rail-sub">
            <button type="button" aria-pressed={drawerOpen} onClick={() => setDrawerOpen(!drawerOpen)}>
              <MessageSquare size={13}/>Codex{stepTurns.length ? ` · ${stepTurns.length}` : ''}
            </button>
            <button type="button" disabled={anyRunning || actionBusy} onClick={() => triggerStep(activeStep)}>
              <RefreshCw size={12}/>重跑
            </button>
          </div>}
        </div>
      </aside>

      <main className="sdd-canvas" ref={canvasRef}>
        <article className="sdd-sheet" key={activeStep + '-' + current.version}>
          <header className="sdd-colophon">
            <div className="sdd-colophon-kicker">
              <span>STAGE 0{meta.index}</span>
              <span>·</span>
              <span>{meta.agent}</span>
              <span>·</span>
              <span>{meta.file}</span>
              {run.steps.spec.data?.targets.length ? <><span>·</span><span>适用 {run.steps.spec.data.targets.join(' / ')}</span></> : null}
            </div>
            <h1>{run.title}</h1>
            <p className="sdd-colophon-lead">{stat.lead}</p>
          </header>

          {actionError && <p role="alert" className="sdd-error"><CircleAlert size={14}/>{actionError}</p>}

          {current.stale && current.status === 'done' && <div className="sdd-inline-confirm warn">
            <div className="sdd-inline-row" style={{ justifyContent: 'space-between' }}>
              <span>{current.stale_reason || '上游产物已更新'}，建议重新生成本步以保持一致。</span>
              <button type="button" className="sdd-cta-sm" disabled={anyRunning || actionBusy} onClick={() => triggerStep(activeStep)}>
                <RefreshCw size={12}/>同步本步
              </button>
            </div>
          </div>}

          {confirmKind === 'assumptions' && blockers.length > 0 && <div className="sdd-inline-confirm warn">
            <div>仍有 {blockers.length} 个阻断问题未答复。建议先由 Codex 记录答复，或确认按默认假设继续生成详设。</div>
            <div className="sdd-inline-row">
              <button type="button" className="sdd-ghost" onClick={() => { openScopedRevise(blockers[0].id, `回复 ${blockers[0].id}：采用「${blockers[0].default_assumption}」`); setConfirmKind('') }}>先去答复</button>
              <button type="button" className="sdd-cta-sm" disabled={actionBusy} onClick={() => triggerStep('design', { accept_assumptions: true })}>
                按默认假设继续<ArrowRight size={12}/>
              </button>
            </div>
          </div>}

          {confirmKind === 'branch' && !run.git.branch_created && <div className="sdd-inline-confirm">
            <div className="sdd-inline-row">
              <GitBranch size={14}/>
              <input type="text" aria-label="开发分支名" value={branchDraft} onChange={e => setBranchDraft(e.target.value)}/>
              <label className="sdd-check">
                <input type="checkbox" checked={modeDraft === 'worktree'} onChange={e => setModeDraft(e.target.checked ? 'worktree' : 'repo')}/>
                worktree 隔离
              </label>
            </div>
            <div className="sdd-inline-row">
              <button type="button" className="sdd-ghost" onClick={() => setConfirmKind('')}>取消</button>
              <button type="button" className="sdd-cta-sm" disabled={actionBusy} onClick={() => triggerStep('code')}>
                创建分支并编码<ArrowRight size={12}/>
              </button>
            </div>
          </div>}

          {rawMd && current.data && <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="button" className="sdd-ghost" onClick={() => copy(run.markdowns?.[activeStep] || renderMarkdown(run, activeStep), `已复制 ${meta.file}`)}>
              <Copy size={12}/>复制 {meta.file}
            </button>
          </div>}

          {current.status === 'running'
            ? <StepProgress run={run} step={activeStep} online={s.online} onCancel={() => s.cancel(run.id)}/>
            : current.data
              ? <StepContent run={run} step={activeStep} raw={rawMd} spotlight={spotlight}
                  onRevise={openScopedRevise} onTrace={handleTrace}/>
              : <div className="sdd-progress">
                <h2>{meta.title}</h2>
                <p>本阶段尚未执行，将由 {meta.agent}（Codex）生成 {meta.file}。</p>
                <button type="button" className="sdd-cta" style={{ marginTop: 18 }} disabled={anyRunning || actionBusy}
                  onClick={() => triggerStep(activeStep)}>
                  启动 {meta.agent}<ArrowRight size={14}/>
                </button>
              </div>}
        </article>
      </main>

      {drawerOpen && current.data && <AgentDrawer key={activeStep + '-' + reviseTarget.seq}
        run={run} step={activeStep} turns={stepTurns}
        scope={reviseTarget.scope} prefill={reviseTarget.prefill}
        busy={chatBusy || current.status === 'running'} error={chatError} demo={demo}
        onClearScope={() => setReviseTarget(prev => ({ ...prev, scope: '' }))}
        onSend={sendChat} onClose={() => setDrawerOpen(false)} copy={copy}/>}
    </div>
  </div>
}
