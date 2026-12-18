import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, ChevronRight,
  CircleAlert, CircleCheck, CodeXml, Copy, Download, GitBranch,
  LoaderCircle, RefreshCw, RotateCcw, SlidersHorizontal, Square, Plus, Hash, Layers, X,
  BookOpenText, Braces, Ellipsis, FileText, ListChecks, ListTree, PanelsTopLeft,
} from 'lucide-react'
import type { WorkbenchTask } from '../data'
import { saveFile } from '../reports'
import { useClock } from '../useClock'
import {
  DEPTH, QUALITY_LABELS, RUN_STATES, STEPS, STEP_META, applyExampleChat, blockingQuestions, nextStep,
  needsReview, reviewExample, type Depth,
  refreshExampleStep, renderMarkdown, requiredStep, sampleRun, specBlockReason, stepCurrent, stepOutline,
  type ChatMode, type GitMode, type SddRun, type SddRunSummary, type SddStep,
} from './model'
import { addAttachments, DOCUMENTS, MAX_CHARS, requirementLength, TEXT_FILES, type RequirementFile } from './attachments'
import { extractDocument, loadExampleSdd, portable, resetExampleSdd, saveExampleSdd, sddApi, sddRequest, type SddService } from './api'
import { StepContent } from './StepContent'
import { DesignReviewPanel } from './DesignReview'
import { LaunchComposer } from '../ComposerFrame'
import { AgentDrawer } from './AgentDrawer'
import { SddTrace } from './SddTrace'
import './sdd.css'

export function SddList({ runs, center = false }: { runs: SddRunSummary[]; center?: boolean }) {
  const [all, setAll] = useState(false)
  if (!runs.length) return null
  const limit = center ? 3 : 5
  return <section className={'sdd sdd-list' + (center ? ' center' : '')}>
    <header>
      <h2>{center ? 'SDD 开发（Codex）' : '最近的开发任务'}</h2>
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
  const [depth, setDepth] = useState<Depth>('auto')
  const fileInput = useRef<HTMLInputElement>(null)
  const [attachments, setAttachments] = useState<RequirementFile[]>([])
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState(false)
  const length = requirementLength(requirement, attachments)
  const tooLong = length > MAX_CHARS
  const [showOpts, setShowOpts] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const project = selectedProject && projects.includes(selectedProject) ? selectedProject : (projects[0] ?? '')
  const projInfo = project ? s.data?.projects[project] : undefined
  const blocked = portable ? '离线版仅可预览附件。请在本机工作台中启动拆解。'
    : s.loading ? '正在连接本机服务…'
    : !s.online ? '拆解需要本机 SDD 服务。请启动服务后重新连接。'
    : !project ? '请先在 review.local.json 中配置本机项目，然后重启服务。'
    : !projInfo?.valid ? '项目目录不可用，请检查 review.local.json 中的 repo_path。'
    : !s.data?.git ? '本机服务找不到 Git，请检查安装后重启服务。'
    : !s.data?.codex ? '本机服务找不到 Codex CLI，请检查安装后重启服务。' : ''
  const startHint = busy ? '启动中' : reading ? '正在读取附件…'
    : tooLong ? '需求总长超过 64,000 字' : blocked || (!length ? '请填写需求或上传文件' : '')

  async function upload(files: FileList) {
    if (!files.length || reading || busy) return
    setReading(true)
    setError('')
    try {
      setAttachments(await addAttachments(requirement, attachments, Array.from(files), extractDocument))
    } catch (err) {
      setError('本次未添加文件。' + (err as Error).message)
    } finally {
      setReading(false)
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (startHint) return
    setBusy(true); setError('')
    try {
      await s.create({
        project,
        requirement: requirement.trim(),
        attachments: attachments.length ? attachments : undefined,
        task_id: ticket,
        base_branch: baseBranch.trim(),
        branch: '',
        git_mode: gitMode,
        depth,
      })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="sdd rf-launch-page">
    <header className="workflow-lead">
      <div>
        <p>SDD 开发</p>
        <h1>聊着聊着，<strong>设计有了轮廓<span>。</span></strong></h1>
      </div>
      <SddTrace/>
    </header>

    <form onSubmit={submit} className={'sdd-form rf-launch' + (dragging ? ' dragging' : '')}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        if (!busy && !reading) setDragging(true)
      }}
      onDragLeave={e => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false)
      }}
      onDrop={e => {
        setDragging(false)
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        void upload(e.dataTransfer.files)
      }}>
      <LaunchComposer action={busy ? '启动中' : '开始拆解'} disabled={!!startHint} busy={busy}
        hint={startHint || '开始拆解 · Ctrl / ⌘ + Enter'} describedBy={blocked ? 'sdd-connection' : undefined}
        icon={reading ? <LoaderCircle size={17} className="sdd-spin"/> : <Plus size={20}/>}
        upload={{ label: reading ? '读取中…' : '上传文件', disabled: busy || reading,
          hint: portable ? '上传 MD、TXT、CSV' : '上传 MD、TXT、CSV、DOCX、XLSX 或文字版 PDF',
          pick: () => fileInput.current?.click() }}>
        <textarea rows={1} aria-label="需求描述" value={requirement} readOnly={busy || reading} aria-invalid={tooLong}
          onChange={e => { setRequirement(e.target.value); setError('') }}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              if (!startHint) e.currentTarget.form?.requestSubmit()
            }
          }}
          onPaste={e => {
            if (!e.clipboardData.files.length) return
            e.preventDefault()
            void upload(e.clipboardData.files)
          }}
          placeholder={dragging ? '松开添加需求文件' : attachments.length ? '补充需求（可选）…' : '写下你的想法，或拖入需求文件…'}/>
      </LaunchComposer>
      {!!attachments.length && <div className="sdd-attachments" aria-label="需求附件">
        {attachments.map(file => <div className="sdd-attachment" key={file.name}>
          <details>
            <summary title="预览将提交的正文"><FileText size={15}/><span>{file.name}</span>
              <small>{Array.from(file.text).length.toLocaleString('en-US')} 字</small><ChevronDown size={13}/></summary>
            <pre>{file.text}</pre>
          </details>
          <button type="button" aria-label={'移除 ' + file.name} disabled={busy || reading}
            onClick={() => { setAttachments(attachments.filter(f => f !== file)); setError('') }}><X size={15}/></button>
        </div>)}
      </div>}
      <input type="file" accept={TEXT_FILES + (portable ? '' : ',' + DOCUMENTS)} multiple ref={fileInput} hidden onChange={e => {
        if (e.target.files) void upload(e.target.files)
        e.target.value = ''
      }}/>
      <div className="rf-launch-tools">
        <label className="rf-option">
          <img src="/frontier.svg" alt=""/>
          {project || '选择项目'}
          <ChevronDown size={13}/>
          <select aria-label="目标项目" value={project} onChange={e => setProject(e.target.value)}>
            {!project && <option value="" disabled>未配置本地项目</option>}
            {projects.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>

        <label className="rf-option">
          <Hash size={15}/>{ticket || '关联 PR / DTS'}
          <ChevronDown size={13}/>
          <select aria-label="关联 PR / DTS" value={ticket} disabled={busy || reading} onChange={e => {
            const id = e.target.value
            setTicket(id)
            const picked = tasks.find(t => t.id === id)
            if (picked && !requirement.trim()) setRequirement(`${picked.title}\n${picked.spec}`)
          }}>
            <option value="">不关联</option>
            {tasks.map(t => <option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
          </select>
        </label>

        <label className="rf-option">
          <Layers size={15}/>{depth === 'auto' ? '自动深度' : DEPTH[depth] + '设计'}
          <ChevronDown size={13}/>
          <select aria-label="设计深度" value={depth} onChange={e => setDepth(e.target.value as Depth)}>
            {Object.entries(DEPTH).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>

        <button type="button" className="rf-option" aria-expanded={showOpts} onClick={() => setShowOpts(!showOpts)}>
          <SlidersHorizontal size={15}/>
          {gitMode === 'worktree' ? 'worktree' : baseBranch.trim() || '分支选项'}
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

    {blocked && <div id="sdd-connection" className="sdd-hint" role="status">
      {s.loading ? <LoaderCircle size={14} className="sdd-spin"/> : <CircleAlert size={14}/>}
      {blocked}
      {portable ? <a href="http://127.0.0.1:8765/#sdd" target="_blank" rel="noreferrer">打开本机工作台<ArrowUpRight size={13}/></a>
        : !s.loading && <button type="button" onClick={s.refresh}>重新连接</button>}
    </div>}
    {(!!attachments.length || length > 32000) && <p className={tooLong ? 'sdd-error' : 'sdd-hint'} role="status">
      {attachments.length > 0 && attachments.length + ' 个附件 · '}{length.toLocaleString('en-US')} / 64,000 字
      {tooLong ? ' · 已超出上限，请精简' : attachments.length > 0 ? ' · 点击文件名预览，拆解时仅提交提取的文字' : ''}
    </p>}
    {projInfo && !blocked && <p className="sdd-hint">
      <CircleCheck size={14}/>
      Codex 已就绪 · {projInfo.has_feature_dir ? `已发现 ${projInfo.feature_dir}/ 特性知识库` : '将只读检索仓库源码'}
    </p>}
    {error && <p className="sdd-error" role="alert"><CircleAlert size={14}/>{error}</p>}

    <SddList runs={s.data?.runs ?? []}/>

    <section className="sdd-example">
      <h2>示例项目</h2>
      <a href="#sdd/example">
        <CodeXml size={16}/><code>{sampleRun.task_id}</code>
        <span>
          <strong>{sampleRun.title}</strong>
          <small>{sampleRun.project}　·　从需求规格到 DT 用例</small>
        </span>
        <span>查看示例<ArrowUpRight size={15}/></span>
      </a>
    </section>

    {blocked && <details className="sdd-help">
      <summary>如何连接本机 Codex 服务？</summary>
      <p>在 <code>rf-demo/review.local.json</code> 中将 <code>projects.*.repo_path</code> 设为本机 Git 仓库根目录。确认 Git 可用、Codex 已登录，在 <code>rf-demo</code> 目录运行 <code>python -m bridge.service</code>。</p>
      <p>{portable ? '服务启动后，在本机工作台重新选择文件。' : '服务启动后，本页会自动重新连接，已选文件会保留。'}</p>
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

const stepIcons = { spec: FileText, design: PanelsTopLeft, code: Braces, dt: ListChecks }

function stepStatus(run: SddRun, step: SddStep): { tone: 'ok' | 'warn' | 'bad' | 'live'; title: string; lead: string } {
  const entry = run.steps[step]
  if (entry.status === 'running') return { tone: 'live', title: '执行中', lead: entry.stage || 'Codex 正在分析上下文…' }
  if (entry.status === 'failed') return { tone: 'bad', title: '执行失败', lead: entry.error || '请检查本机 Codex 日志后重试。' }
  if (!entry.data) return { tone: 'warn', title: '待启动', lead: `等待 ${STEP_META[step].agent} 生成 ${STEP_META[step].file}。` }
  if (step === 'spec') {
    const d = run.steps.spec.data!
    const reason = specBlockReason(d)
    if (reason) return { tone: 'bad', title: reason, lead: d.quality_summary }
    const pending = blockingQuestions(d).length
    return {
      tone: pending || d.quality_gate === 'CLARIFY' ? 'warn' : 'ok',
      title: pending ? `${pending} 项待确认` : QUALITY_LABELS[d.quality_gate],
      lead: d.quality_summary,
    }
  }
  if (step === 'design') {
    const d = run.steps.design.data!
    if (run.design_review?.status === 'running') return { tone: 'live', title: '检视中', lead: run.design_review.stage }
    if (needsReview(run)) return { tone: 'warn', title: '待处理', lead: '需通过当前版本的设计检视才能继续编码。' }
    if (run.design_review) return { tone: 'ok', title: '检视通过', lead: d.design_goal }
    return { tone: 'ok', title: `${d.final_cps.length} 个修改点`, lead: d.design_goal }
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
    tone: d.code_gaps.length || covered < d.coverage.length ? 'warn' : 'ok',
    title: `${d.cases.length} 条用例 · 未执行`,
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
  const [activeStep, setActiveStep] = useState<SddStep>(() =>
    demo && run?.design_review && run.current_step === 'design' ? 'design' : 'spec')
  const [rawMd, setRawMd] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [focusSec, setFocusSec] = useState('')
  const [spotlight, setSpotlight] = useState({ seq: 0, id: '' })
  const [reviseTarget, setReviseTarget] = useState({ seq: 0, scope: '', prefill: '' })
  const [chatBusy, setChatBusy] = useState(false)
  const [chatError, setChatError] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [confirmKind, setConfirmKind] = useState<'' | 'assumptions' | 'branch'>('')
  const [branchDraft, setBranchDraft] = useState(() => demo ? loadExampleSdd().git.branch : '')
  const [modeDraft, setModeDraft] = useState<GitMode>(() => demo ? loadExampleSdd().git.mode : 'repo')
  const canvasRef = useRef<HTMLDivElement>(null)

  const initialized = useRef(false)
  const [loadError, setLoadError] = useState('')
  const summaryUpdated = s.data?.runs.find(r => r.id === id)?.updated

  const reload = useCallback(async () => {
    if (!id || demo) return
    try {
      const detail = await sddRequest<SddRun>('/' + id)
      setLoadError('')
      setRun(prev => prev && prev.updated > detail.updated ? prev : detail)
      if (!initialized.current) {
        initialized.current = true
        setActiveStep(detail.current_step)
        setBranchDraft(detail.git.branch)
        setModeDraft(detail.git.mode)
      }
    } catch (err) {
      setLoadError((err as Error).message)
    }
  }, [id, demo])

  useEffect(() => {
    if (!id || demo) return
    queueMicrotask(() => void reload())
  }, [id, demo, summaryUpdated, reload, s.online])

  useEffect(() => {
    if (!loadError || !s.online) return
    const timer = window.setInterval(reload, 5000)
    return () => window.clearInterval(timer)
  }, [loadError, reload, s.online])

  // Keep only one toolbar popover open. Close it on outside click or Escape.
  useEffect(() => {
    function dismiss(event: Event) {
      const menu = canvasRef.current?.querySelector<HTMLDetailsElement>('.sdd-menu[open]')
      if (!menu || !(event.target instanceof Node)) return
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        menu.querySelector('summary')?.focus()
      } else if (menu.contains(event.target) && !(event.target instanceof Element && event.target.closest('button,a'))) {
        return
      }
      menu.open = false
    }
    document.addEventListener('click', dismiss, true)
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('click', dismiss, true)
      document.removeEventListener('keydown', dismiss)
    }
  }, [])

  // Track the visible section for the compact table of contents.
  useEffect(() => {
    const scroller = canvasRef.current
    if (!scroller || rawMd) return
    const onScroll = () => {
      const nodes = scroller.querySelectorAll<HTMLElement>('.sdd-sec[id], .sdd-origin[id]')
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
    return <div className="sdd rf-launch-page">
      <a href="#sdd" className="sdd-ghost"><ArrowLeft size={15}/>全部 SDD</a>
      <p className="sdd-hint">{loadError || (s.loading ? '正在读取 SDD 记录…' : !s.online ? '请连接本机 SDD 服务。' : '找不到这次 SDD 运行。')}</p>
    </div>
  }

  const meta = STEP_META[activeStep]
  const current = run.steps[activeStep]
  const next = nextStep(activeStep)
  const blockers = activeStep === 'spec' ? blockingQuestions(run.steps.spec.data) : []
  const reviewing = run.design_review?.status === 'running'
  const anyRunning = reviewing || STEPS.some(k => run.steps[k].status === 'running')
  const busy = anyRunning || chatBusy || actionBusy
  const upstream = requiredStep(run, activeStep)
  const specBlocked = activeStep === 'spec' && !!specBlockReason(run.steps.spec.data)
  const stepTurns = run.revisions.filter(r => r.step === activeStep)
  const outline = stepOutline(run, activeStep)
  const activeAnchor = outline.some(o => o.id === focusSec) ? focusSec : (outline[0]?.id ?? '')
  const stat = stepStatus(run, activeStep)

  function updateDemo(nextRun: SddRun) {
    saveExampleSdd(nextRun)
    setRun(nextRun)
  }

  function switchStep(k: SddStep) {
    if (activeStep !== k) {
      setDrawerOpen(false)
      setChatError('')
      setReviseTarget(prev => ({ seq: prev.seq + 1, scope: '', prefill: '' }))
    }
    setActiveStep(k)
    setRawMd(false)
    setActionError('')
    setConfirmKind('')
    setSpotlight(prev => prev.id ? { seq: prev.seq + 1, id: '' } : prev)
    setFocusSec('')
    canvasRef.current?.scrollTo({ top: 0, behavior: 'instant' })
  }

  function jumpToSection(secId: string) {
    setRawMd(false)
    setFocusSec(secId)
    requestAnimationFrame(() => {
      const section = canvasRef.current?.querySelector<HTMLElement>('#' + secId)
      if (section instanceof HTMLDetailsElement) section.open = true
      section?.scrollIntoView({ block: 'start' })
    })
  }

  function handleTrace(targetStep: SddStep, itemId: string) {
    if (targetStep !== activeStep) {
      switchStep(targetStep)
    } else {
      setRawMd(false)
      setConfirmKind('')
    }
    setSpotlight(prev => ({ seq: prev.seq + 1, id: itemId }))
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        canvasRef.current?.querySelector<HTMLElement>('#item-' + CSS.escape(itemId))?.scrollIntoView({ block: 'center' })
      })
    })
  }

  function openScopedRevise(scope: string, prefill = '') {
    setConfirmKind('')
    setReviseTarget(prev => ({ seq: prev.seq + 1, scope, prefill }))
    setDrawerOpen(true)
  }

  async function startReview() {
    if (!run || busy) return
    setConfirmKind('')
    setActionError('')
    if (demo) return updateDemo(reviewExample(run))
    setActionBusy(true)
    try {
      const detail = await s.reviewDesign(run)
      setRun(prev => prev && prev.updated > detail.updated ? prev : detail)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setActionBusy(false)
    }
  }

  async function stopReview() {
    if (!run || !reviewing || demo) return
    setActionError('')
    try {
      await s.cancel(run.id, run.design_review?.attempt)
    } catch (err) {
      setActionError((err as Error).message)
    }
  }

  async function triggerStep(target: SddStep, opts: { accept_assumptions?: boolean } = {}, branchConfirmed = false) {
    if (!run || busy) return
    const needed = requiredStep(run, target)
    if (needed && !(target === 'design' && needed === 'spec' && opts.accept_assumptions && !specBlocked)) {
      switchStep(needed)
      setActionError('请先处理「' + STEP_META[needed].label + '」，然后再继续。')
      return
    }
    if (target === 'code' && !run.git.branch_created && !demo && !branchConfirmed) {
      setConfirmKind('branch')
      canvasRef.current?.scrollTo({ top: 0 })
      return
    }
    setActionError(''); setConfirmKind('')
    if (demo) {
      updateDemo(refreshExampleStep(run, target, opts.accept_assumptions))
      switchStep(target)
      return
    }
    setActionBusy(true)
    try {
      const body = target === 'code' && !run.git.branch_created
        ? { git_mode: modeDraft, branch: branchDraft.trim() || run.git.branch }
        : opts
      const updated = await s.runStep(run, target, body)
      setRun(prev => prev && prev.updated > updated.updated ? prev : updated)
      switchStep(target)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setActionBusy(false)
    }
  }

  async function sendChat(mode: ChatMode, message: string) {
    if (!run || busy) return false
    if (mode === 'revise' && upstream) {
      setChatError('请先处理「' + STEP_META[upstream].label + '」，再修订本步。')
      return false
    }
    setChatError('')
    setChatBusy(true)
    try {
      if (demo) updateDemo(applyExampleChat(run, activeStep, mode, message))
      else {
        await s.chatStep(run, activeStep, mode, message)
        await reload()
      }
      setReviseTarget(prev => ({ ...prev, scope: '', prefill: '' }))
      return true
    } catch (err) {
      setChatError((err as Error).message)
      return false
    } finally {
      setChatBusy(false)
    }
  }

  const nextLabel = next === 'design' ? (blockers.length ? '进入详设' : '确认规格，进入详设')
    : next === 'code' ? (run.git.branch_created ? '更新分支代码' : '确认详设，开分支')
    : next === 'dt' ? '确认变更，设计 DT' : ''

  const spec = run.steps.spec.data
  const hasDocument = current.data && current.status !== 'running'
  const showDrawer = drawerOpen && !!current.data
  const stepError = current.status === 'failed' || current.status === 'cancelled' || !!current.error
  const outdated = !!hasDocument && !stepError && !stepCurrent(run, activeStep)
  const statusTitle = current.status === 'cancelled' ? '已停止' : stepError ? '执行异常' : outdated ? '需同步' : stat.title
  const secondaryAction = blockers.length > 0 || current.stale || stepError || stat.tone === 'bad'

  function continueFromHere() {
    if (!next || busy) return
    if (specBlocked) {
      openScopedRevise('', '补充需求信息：')
      return
    }
    if (blockers.length) {
      setRawMd(false)
      setConfirmKind('assumptions')
      canvasRef.current?.scrollTo({ top: 0 })
      return
    }
    void triggerStep(next)
  }

  return <div className="sdd sdd-studio">
    <div className={'sdd-workspace' + (showDrawer ? ' with-drawer' : '')}>
      <div className="sdd-reader">
        <div className="sdd-canvas" ref={canvasRef}>
          <div className="sdd-sheet">
            <div className="sdd-tools">
              <a href="#sdd"><ArrowLeft size={15}/>全部 SDD</a>
              {run.task_id && <code>{run.task_id}</code>}
              <span className="sdd-version">{demo && '离线示例'}{current.version > 0 && (demo ? ' · ' : '') + 'v' + current.version}</span>
              {(demo || run.files.length > 0) && <details className="sdd-menu">
                <summary><Download size={15}/>下载<ChevronDown size={12}/></summary>
                <div>{demo ? <>
                  {STEPS.map(k => <button key={k} type="button" onClick={() => saveFile(STEP_META[k].file, renderMarkdown(run, k))}>{STEP_META[k].file}</button>)}
                  <button type="button" onClick={() => saveFile('sdd.json', JSON.stringify(run, null, 2))}>sdd.json</button>
                </> : run.files.map(name => <a key={name} href={`${sddApi}/${run.id}/files/${encodeURIComponent(name)}`} download>{name}</a>)}</div>
              </details>}
              <details className="sdd-menu">
                <summary aria-label="更多操作" title="更多操作"><Ellipsis size={19}/></summary>
                <div>
                  <div className="sdd-file-info">
                    <strong>{meta.file}</strong>
                    <span>{run.project}</span>
                    <span>{run.git.base_branch}@{run.git.base_sha.slice(0, 7)}</span>
                    {run.pre_knowledge.available && <span>{run.pre_knowledge.dir}/</span>}
                  </div>
                  {run.git.branch_created && <button type="button" title={run.git.branch} onClick={() => copy(run.git.branch, '已复制分支名')}>
                    <GitBranch size={15}/>复制分支名
                  </button>}
                  {current.data && <button type="button" aria-pressed={rawMd} onClick={() => {
                    setConfirmKind('')
                    setRawMd(!rawMd)
                    canvasRef.current?.scrollTo({ top: 0 })
                  }}><BookOpenText size={15}/>{rawMd ? '返回排版' : '查看 Markdown'}</button>}
                  {current.data && <button type="button" disabled={busy} onClick={() => triggerStep(activeStep)}>
                    <RefreshCw size={14}/>重跑本阶段
                  </button>}
                  {demo && <button type="button" onClick={() => {
                    setRun(resetExampleSdd()); setChatError(''); setDrawerOpen(false); switchStep('spec')
                  }}><RotateCcw size={15}/>重置示例</button>}
                </div>
              </details>
            </div>
            <header className="sdd-heading">
              <h1>{run.title}</h1>
              <div className="sdd-meta">
                <span><GitBranch size={14}/>{run.project}</span>
                {!!spec?.targets.length && <span>{spec.targets.join(' / ')}</span>}
                {spec?.depth && <span>{DEPTH[spec.depth]}设计</span>}
                {run.git.branch_created && activeStep === 'code' && <button type="button" onClick={() => copy(run.git.branch, '已复制分支名')}>
                  <code>{run.git.branch}</code><Copy size={13}/>
                </button>}
              </div>
            </header>

            <div className="sdd-axis">
              <nav className="sdd-axis-steps" aria-label="SDD 四阶段">
                {STEPS.map((k, idx) => {
                  const entry = run.steps[k]
                  const ready = idx === 0 || run.steps[STEPS[idx - 1]].status === 'done'
                  const Icon = stepIcons[k]
                  const state = k === 'design' && reviewing ? '正在检视'
                    : entry.status === 'running' ? '正在执行'
                    : entry.error || entry.status === 'failed' ? '执行异常'
                    : entry.stale ? '需同步' : entry.status === 'done' ? '已生成' : '待启动'
                  return <button key={k} type="button" aria-pressed={activeStep === k}
                    title={STEP_META[k].label + ' · ' + state} disabled={!ready && entry.status === 'pending'}
                    onClick={() => switchStep(k)}>
                    {entry.status === 'running' || (k === 'design' && reviewing) ? <LoaderCircle className="sdd-spin" size={17}/> : <Icon size={17}/>}
                    {STEP_META[k].label}
                    {(entry.stale || entry.error || entry.status === 'failed') && <i className="sdd-step-dot" aria-label={state}/>}
                  </button>
                })}
              </nav>
              {hasDocument && !!outline.length && <details className="sdd-menu" key={activeStep}>
                <summary aria-label="章节目录"><ListTree size={16}/><span>目录</span><ChevronDown size={12}/></summary>
                <div>
                  {outline.map(item => <button key={item.id} type="button"
                    aria-current={!rawMd && activeAnchor === item.id ? 'true' : undefined}
                    onClick={() => jumpToSection(item.id)}>
                    {item.label}{item.alert && <i className="sdd-step-dot"/>}
                  </button>)}
                </div>
              </details>}
            </div>
            <article className="sdd-document" key={activeStep + '-' + current.version}>
              {stepError && <p className="sdd-error" role="alert"><CircleAlert size={16}/>{current.error || '已停止，可重新启动本步。'}</p>}
              {loadError && <p role="alert" className="sdd-error">{loadError}</p>}
              {actionError && <p role="alert" className="sdd-error"><CircleAlert size={14}/>{actionError}</p>}

              {upstream && !anyRunning ? <div className="sdd-inline-confirm warn">
                <div className="sdd-inline-row">
                  <span>请先处理「{STEP_META[upstream].label}」，再继续本步。</span>
                  <button type="button" className="sdd-cta-sm" onClick={() => switchStep(upstream)}>
                    前往{STEP_META[upstream].label}<ArrowRight size={12}/>
                  </button>
                </div>
              </div> : outdated && <div className="sdd-inline-confirm warn">
                <div className="sdd-inline-row" style={{ justifyContent: 'space-between' }}>
                  <span>{current.stale_reason || '上游产物已更新'}，请重新生成本步。</span>
                  <button type="button" className="sdd-cta-sm" disabled={busy} onClick={() => triggerStep(activeStep)}>
                    <RefreshCw size={12}/>同步本步
                  </button>
                </div>
              </div>}

              {activeStep === 'design' && !rawMd && !upstream && stepCurrent(run, 'design') &&
                <DesignReviewPanel run={run} busy={busy} start={startReview} stop={stopReview}
                  onTrace={handleTrace} onRevise={openScopedRevise}/>}

              {confirmKind === 'branch' && !run.git.branch_created && !needsReview(run) && <div className="sdd-inline-confirm">
                <strong>{modeDraft === 'worktree' ? '在独立工作区创建分支' : '在主仓库创建并切换分支'}</strong>
                <div className="sdd-inline-row">
                  <GitBranch size={14}/>
                  <input type="text" aria-label="开发分支名" value={branchDraft} onChange={e => setBranchDraft(e.target.value)}/>
                  <label className="sdd-check">
                    <input type="checkbox" checked={modeDraft === 'worktree'} onChange={e => setModeDraft(e.target.checked ? 'worktree' : 'repo')}/>
                    使用独立 worktree
                  </label>
                </div>
                <div className="sdd-inline-row">
                  <button type="button" className="sdd-ghost" onClick={() => setConfirmKind('')}>取消</button>
                  <button type="button" className="sdd-cta-sm" disabled={busy} onClick={() => triggerStep('code', {}, true)}>
                    创建分支并编码<ArrowRight size={12}/>
                  </button>
                </div>
              </div>}

              {rawMd && current.data && <div className="sdd-inline-row sdd-md-tools">
                <button type="button" className="sdd-ghost" onClick={() => setRawMd(false)}><ArrowLeft size={14}/>返回排版</button>
                <button type="button" className="sdd-ghost" onClick={() => copy(run.markdowns?.[activeStep] || renderMarkdown(run, activeStep), `已复制 ${meta.file}`)}>
                  <Copy size={12}/>复制 {meta.file}
                </button>
              </div>}

              {current.status === 'running'
                ? <StepProgress key={current.attempt} run={run} step={activeStep} online={s.online} onCancel={() => s.cancel(run.id, current.attempt)}/>
                : current.data
                  ? <StepContent key={spotlight.seq} run={run} step={activeStep} raw={rawMd} spotlight={spotlight.id}
                      onAcceptAssumptions={confirmKind === 'assumptions' ? () => triggerStep('design', { accept_assumptions: true }) : undefined}
                      onRevise={openScopedRevise} onTrace={handleTrace}/>
                  : <div className="sdd-progress">
                    <h2>{meta.title}</h2>
                    <p>由 {meta.agent}（Codex）生成 {meta.file}。</p>
                    {!upstream && confirmKind !== 'branch' && <button type="button" className="sdd-cta" style={{ marginTop: 18 }} disabled={busy}
                      onClick={() => triggerStep(activeStep)}>
                      启动 {meta.agent}<ArrowRight size={14}/>
                    </button>}
                  </div>}
            </article>
          </div>
        </div>
        {current.data && <footer className="sdd-foot">
          <div className="sdd-actions">
            <button type="button" className="sdd-assistant" aria-pressed={showDrawer} onClick={() => {
              setReviseTarget(prev => ({ seq: prev.seq + 1, scope: '', prefill: '' }))
              setDrawerOpen(!showDrawer)
            }}>
              <img src="/frontier.svg" alt=""/><span>{showDrawer ? '收起' : '询问'} Codex</span>
              {!!stepTurns.length && <small>{stepTurns.length}</small>}
            </button>
            <span className="sdd-status" data-tone={stepError ? 'bad' : current.stale ? 'warn' : stat.tone} title={stat.lead}>
              {statusTitle}
            </span>
            {confirmKind === 'assumptions' ? <button type="button" className="sdd-cta secondary" onClick={() => setConfirmKind('')}>取消</button>
            : upstream || outdated ? null
            : stepError && current.pending_revision ? <button type="button" className="sdd-cta" disabled={busy}
              onClick={() => openScopedRevise('', current.pending_revision)}>重新编辑修订</button>
            : stepError ? <button type="button" className="sdd-cta" disabled={busy} onClick={() => triggerStep(activeStep)}>重试本步</button>
            : current.status === 'running' ? null
            : activeStep === 'design' && needsReview(run) ? <button type="button" className="sdd-cta secondary" onClick={() => jumpToSection('sec-review')}>
              查看设计检视<ArrowRight size={15}/>
            </button>
            : next ? <button type="button" className={'sdd-cta' + (secondaryAction ? ' secondary' : '')}
              disabled={busy || !!confirmKind} onClick={continueFromHere}>
              {specBlocked ? '补充需求' : nextLabel}
              {actionBusy ? <LoaderCircle size={14} className="sdd-spin"/> : <ArrowRight size={15}/>}
            </button> : <a className="sdd-cta" href="#review">前往 Code Review<ArrowUpRight size={14}/></a>}
          </div>
        </footer>}
      </div>
      {showDrawer && <AgentDrawer key={activeStep + '-' + reviseTarget.seq}
        run={run} step={activeStep} turns={stepTurns}
        scope={reviseTarget.scope} prefill={reviseTarget.prefill}
        busy={busy} error={chatError} demo={demo}
        onClearScope={() => setReviseTarget(prev => ({ ...prev, scope: '' }))}
        onSend={sendChat} onClose={() => setDrawerOpen(false)} copy={copy}/>}
    </div>
  </div>
}
