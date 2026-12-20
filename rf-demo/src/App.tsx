import { Activity, useEffect, useMemo, useRef, useState } from 'react'
import { Bell, BookOpen, Boxes, Check, ChevronRight, CircleDot, Milestone, FlaskConical, FolderGit2, GitBranch, House, LayoutDashboard, Menu, MessageCircle, PanelLeft, Plus, Search, SquarePlus, SquareTerminal, Workflow, X } from 'lucide-react'
import { PROFILE_NAME, restoreTaskProfile, DOCS_LIST, INITIAL_PA_DATASETS, INITIAL_SKILLS, INITIAL_TASKS, WORKFLOW_STAGES, type PaDataset, type SkillItem, type WorkbenchTask } from './data'
import { DocsModule, NewSkillModal, NewTaskModal, PaAnalyzerModule, SkillContractDrawer, SkillsModule, WorkflowModule } from './rf_sw_workbench'
import { advance, createRun, decide, seedRuns, toolGroups, tools, workflows, type Env, type Flow, type Launch, type Run } from './runs'
import { icons } from './catalog'
import { AnalysisPage } from './AnalysisPages'
import { BrandIntro } from './cover/BrandIntro'
import { Cover } from './cover/Cover'
import { Chat } from './Chat'
import { TaskContext } from './taskContext'
import { Planner } from './Entry'
import type { Draft } from './planning'
import { TasksModule } from './Items'
import { TaskDetail } from './TaskDetail'
import { mine, record, relate, restoreWork, stage as workStage, track, type Change, type Mode } from './tracking'
import { Dashboard, Inbox, RunTable, Running, TaskCount } from './Dashboard'
import { Environment, Picker, Setup } from './Launch'
import { RunDetail } from './RunDetail'
import { ReviewList, ReviewPage } from './review/ReviewPage'
import { useReviews } from './review/api'
import { SddList, SddPage } from './sdd/SddPage'
import { useSdd } from './sdd/api'
import { GraphifyList, GraphifyPage } from './graphify/GraphifyPage'
import { useGraphify } from './graphify/api'
import { DtList, DtPage } from './dt/DtPage'
import { useDt } from './dt/api'
import { loadDtReports, type DtGateReport } from './dt/model'
import { mergeDtsTasks, useDtsTickets } from './dts/api'
import { DtsDetailDrawer } from './dts/DtsDetailDrawer'
import { DtsTransitionWorkspace } from './dts/DtsTransitionWorkspace'
import { getOfflineDtsTasks, OFFLINE_DTS_FIXTURE_IDS } from './dts/fixtures'
import { FvtoolPage } from './fvtool/FvtoolPage'
import { saveFile } from './reports'

const pages = {
  home: ['首页', House], chat: ['智能对话', MessageCircle], workflow: ['工作流', Workflow],
  dashboard: ['工作台', LayoutDashboard], runs: ['运行中心', SquareTerminal],
  'version-plan': ['Version Plan', Milestone], dts: ['DTS', CircleDot],
  sdd: [workflows.sdd, icons.sdd], fir: ['FVTool', icons.fir], pa: [workflows.pa, icons.pa],
  cp: [workflows.cp, icons.cp], review: [workflows.review, icons.review], dt: [workflows.dt, icons.dt],
  graphify: [workflows.graphify, icons.graphify], board: [workflows.board, icons.board], logs: [workflows.logs, icons.logs],
  guide: ['流程指引', GitBranch], docs: ['资料与复盘', BookOpen], skills: ['Skills 与插件', Boxes],
} as const
type Page = keyof typeof pages
const groups: (readonly [string, readonly Page[]])[] = [
  ['工作空间', ['home','chat','workflow','dashboard','runs']], ['我的工作',['version-plan','dts']], ...toolGroups, ['资源', ['guide','docs','skills']],
]
const key = 'frontier.rf.prototype.v2'
function initial() {
  let stored
  try { stored = JSON.parse(localStorage.getItem(key) || 'null') } catch { /* first run */ }
  return {
    tasks: restoreWork((stored?.tasks as WorkbenchTask[] | undefined)?.map(restoreTaskProfile) ?? INITIAL_TASKS, !!stored?.workSeeded),
    runs: (stored?.runs as Run[] | undefined)?.map(r=>advance(r, Date.now())) ?? seedRuns(Date.now()),
    skills: (stored?.skills as SkillItem[]) ?? INITIAL_SKILLS,
    env: (stored?.env as Env) ?? 'local',
    datasets: [...((stored?.imports as PaDataset[]) ?? []), ...INITIAL_PA_DATASETS],
  }
}
function currentPage(): Page {
  const v = location.hash.slice(1)
  if (v === 'tasks') return 'version-plan'
  if (v === 'fvtool' || v === 'fir/studio') return 'fir'
  if (v.startsWith('review/')) return 'review'
  if (v.startsWith('sdd/')) return 'sdd'
  if (v.startsWith('graphify/')) return 'graphify'
  if (v.startsWith('dt/')) return 'dt'
  if (v.startsWith('dts/')) return 'dts'
  return Object.hasOwn(pages, v) ? v as Page : 'home'
}
function currentDtsTransition() {
  return location.hash.match(/^#dts\/([A-Za-z0-9_-]{3,40})\/transition$/)?.[1] ?? ''
}
function currentReview() {
  return location.hash.match(/^#review\/(example|[a-f0-9]{32})$/)?.[1] ?? ''
}
function currentSdd() {
  return location.hash.match(/^#sdd\/(example|[a-f0-9]{32})$/)?.[1] ?? ''
}
function currentGraphify() {
  return location.hash.match(/^#graphify\/(example|[a-f0-9]{32})$/)?.[1] ?? ''
}
function currentDt() {
  return location.hash.match(/^#dt\/(example|dt-[a-z0-9]+)$/)?.[1] ?? ''
}

export default function App() {
  const [seed] = useState(initial)
  const [page, setPage] = useState(currentPage)
  const reviews = useReviews()
  const dt = useDt()
  const sdd = useSdd()
  const graphify = useGraphify()
  const [reviewId, setReviewId] = useState(currentReview)
  const [sddId, setSddId] = useState(currentSdd)
  const [graphifyId, setGraphifyId] = useState(currentGraphify)
  const [dtId, setDtId] = useState(currentDt)
  const [dtsTransitionId, setDtsTransitionId] = useState(currentDtsTransition)
  const [dtReports, setDtReports] = useState<DtGateReport[]>(loadDtReports)
  const [intent, setIntent] = useState({id:0, text:''})
  const [tasks, setTasks] = useState(seed.tasks)
  const [dtsDraftFlags, setDtsDraftFlags] = useState<Record<string, boolean>>({})
  const [offlinePersonal, setOfflinePersonal] = useState<Record<string, Partial<typeof seed.tasks[number]['personal']>>>({})
  const dts = useDtsTickets('myTodos', incoming => {
    setTasks(prev => mergeDtsTasks(prev, incoming, true))
  })
  const allTasks = useMemo(() => {
    const decorated = tasks.map(t => (
      t.dtsMeta && Object.hasOwn(dtsDraftFlags, t.id)
        ? { ...t, dtsMeta: { ...t.dtsMeta, hasDraft: dtsDraftFlags[t.id] } }
        : t
    ))
    if (dts.online) return decorated
    const offline = getOfflineDtsTasks().map(t => ({
      ...t,
      dtsMeta: t.dtsMeta && Object.hasOwn(dtsDraftFlags, t.id)
        ? { ...t.dtsMeta, hasDraft: dtsDraftFlags[t.id] }
        : t.dtsMeta,
      personal: offlinePersonal[t.id] ? { ...t.personal, ...offlinePersonal[t.id] } : t.personal,
    }))
    return [...offline, ...decorated.filter(t => !OFFLINE_DTS_FIXTURE_IDS.has(t.id))]
  }, [tasks, dts.online, dtsDraftFlags, offlinePersonal])
  const [skills, setSkills] = useState(seed.skills)
  const [runs, setRuns] = useState(seed.runs)
  const [datasets, setDatasets] = useState(seed.datasets)
  const [env, setEnv] = useState(seed.env)
  const [pa, setPa] = useState(INITIAL_PA_DATASETS[0].id)
  const [taskId, setTaskId] = useState('')
  const [skillId, setSkillId] = useState('')
  const [runId, setRunId] = useState('')
  const [pickerTask, setPickerTask] = useState('')
  const [initialTask, setInitialTask] = useState('')
  const [preset, setPreset] = useState<Run>()
  const [taps, setTaps] = useState<number>()
  const [firStudio, setFirStudio] = useState(location.hash === '#fir/studio')
  const [popup, setPopup] = useState<'task'|'skill'|'picker'|'search'|'inbox'|''>('')
  const [query, setQuery] = useState('')
  const [expanded, expand] = useState(false)
  const [collapsed, collapse] = useState(false)
  const [editing, editTask] = useState<Mode>()
  const returnFocus = useRef<HTMLElement | null>(null)
  const workType = page==='version-plan' ? 'REQ' : page==='dts' ? 'ISS' : undefined
  const [doc, setDoc] = useState(DOCS_LIST[0].id)
  const [tag, setTag] = useState('全部')
  const [category, setCategory] = useState('全部')
  const [stage, setStage] = useState(WORKFLOW_STAGES[0].id)
  const [checklist, setChecklist] = useState<Record<string,boolean>>({})
  const [toast, setToast] = useState('')
  const [quota, setQuota] = useState(false)
  const timeout = useRef<number | undefined>(undefined)
  const activeTask = allTasks.find(t => t.id === taskId)
  const skill = skills.find(s => s.id === skillId)
  const run = runs.find(r => r.id === runId)
  const count = runs.filter(r => r.phase === 'running').length

  useEffect(() => {
    const tick = () => {
      const time = Date.now()
      setRuns(prev => {
        const next = prev.map(r => advance(r,time))
        return next.some((r,i) => r !== prev[i]) ? next : prev
      })
    }
    if (!count) return
    const timer = setInterval(tick, 700)
    return () => clearInterval(timer)
  }, [count])

  useEffect(() => {
    try {
      const imports = datasets.filter(d => d.importedChart)
      localStorage.setItem(key, JSON.stringify({tasks, workSeeded:true, skills, env, runs, imports}))
      if (quota) queueMicrotask(()=>setQuota(false))
    } catch { if (!quota) queueMicrotask(()=>setQuota(true)) }
  }, [runs, tasks, skills, env, datasets, quota])

  function close() {
    setPopup(''); setTaskId(''); setRunId(''); setSkillId(''); expand(false); setQuery('')
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') close()
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        close(); setPopup('search')
      }
    }
    function onHash() {
      setReviewId(currentReview())
      setSddId(currentSdd())
      setGraphifyId(currentGraphify())
      setDtId(currentDt())
      setDtsTransitionId(currentDtsTransition())
      setFirStudio(location.hash === '#fir/studio')
      setPage(currentPage()); setInitialTask(''); setPreset(undefined); setTaps(undefined)
      close(); window.scrollTo(0,0)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('hashchange', onHash)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('hashchange', onHash)
      clearTimeout(timeout.current)
    }
  }, [])
  useEffect(() => {
    if (!popup && !taskId && !runId && !skillId && !expanded) return
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [popup,taskId,runId,skillId,expanded])

  function notify(message: string) {
    setToast(message)
    clearTimeout(timeout.current)
    timeout.current = window.setTimeout(() => setToast(''), 3000)
  }
  function copy(value:string, message='已复制') {
    if (!navigator.clipboard) { notify('当前浏览器无法访问剪贴板'); return }
    navigator.clipboard.writeText(value).then(() => notify(message), () => notify('无法复制，请手动选择内容'))
  }
  function go(p:Page, item = '', source?: Run, requestedTaps?:number) {
    close()
    setReviewId('')
    setSddId('')
    setGraphifyId('')
    setDtId('')
    setDtsTransitionId('')
    setFirStudio(false)
    setInitialTask(item); setPreset(source); setTaps(requestedTaps)
    if (p==='pa' && item) setPa(tasks.find(t=>t.id===item)?.linkedPaId ?? pa)
    if (location.hash !== '#' + p) history.pushState(null, '', '#' + p)
    setPage(p); window.scrollTo(0,0)
  }
  function openTask(id:string, mode?:Mode) {
    if(!taskId && document.activeElement instanceof HTMLElement) returnFocus.current=document.activeElement
    close()
    editTask(mode)
    setTaskId(id)
    if(allTasks.find(t=>t.id===id)?.personal.unread) change(id,{unread:false})
  }
  function openDtsTransition(id: string) {
    close()
    setPage('dts')
    setDtsTransitionId(id)
    const hash = '#dts/' + id + '/transition'
    if (location.hash !== hash) history.pushState(null, '', hash)
    window.scrollTo(0, 0)
  }
  function leaveDtsTransition() {
    setDtsTransitionId('')
    if (location.hash !== '#dts') history.pushState(null, '', '#dts')
    setPage('dts')
  }
  useEffect(()=>{
    if(taskId || !returnFocus.current) return
    returnFocus.current.focus({preventScroll:true})
    returnFocus.current=null
  },[taskId])
  function openDraft(draft:Draft, id:string) { go(draft.kind,id,undefined,draft.taps) }
  function planFromChat(text:string) {
    setIntent(prev=>({id:prev.id+1, text}))
    go('workflow')
  }
  function openRun(id:string) { close(); setRunId(id) }
  function openSkill(id:string) { close(); setSkillId(id) }
  function showPa(id:string) { setPa(id); go('pa') }
  function showDoc(id:string) { setDoc(id); setTag('全部'); go('docs') }
  const change:Change = (id, personal) => {
    const eventTime=personal.phase!==undefined ? {changed:Date.now()} : {}
    if (!dts.online && OFFLINE_DTS_FIXTURE_IDS.has(id)) {
      setOfflinePersonal(prev => ({ ...prev, [id]: { ...prev[id], ...personal, ...eventTime } }))
      return
    }
    setTasks(prev=>prev.map(t=>t.id===id ? {...t,personal:{...t.personal,...personal,...eventTime}} : t))
  }
  function toggleSkill(id:string) { setSkills(prev => prev.map(s => s.id === id ? {...s, enabled:!s.enabled} : s)) }
  function start(input:Launch) {
    const id = 'RUN-' + (Number(runs[0]?.id.split('-')[1] || 128) + 1)
    setRuns(prev => [createRun(id, input, Date.now()), ...prev])
    openRun(id)
  }
  function choose(kind:Flow) {
    if (kind === 'skill') return
    go(kind, pickerTask)
  }
  function startSkill(s?:SkillItem) {
    if (!s) { setPickerTask(taskId); close(); setPopup('picker'); return }
    start({ kind:'skill', taskId, env, skillId:s.id, title:s.name, input:s.version + ' · ' + s.summary })
  }
  function nextId(type: 'REQ'|'ISS') {
    return String(1 + Math.max(0,...tasks.filter(t=>t.type===type).map(t=>Number(t.id.slice(4))))).padStart(3,'0')
  }
  function issue(r: Run, summary: string) {
    if (r.issueId) { openTask(r.issueId); return }
    const id = 'ISS-' + nextId('ISS')
    const source = tasks.find(t => t.id === r.taskId)
    const item:WorkbenchTask = {
      id, type:'ISS', title:summary, status:'待分诊', stageId:source?.stageId ?? 'stage-01',
      assignee:PROFILE_NAME, domain:source?.domain ?? '射频算法', updatedAt:'刚刚', repoPath:source?.repoPath ?? '/workspace/dpd_sim', sshHost:'dev@rf-lab-01',
      linkedPaId:r.dataset ?? null, spec:`来自 ${r.id} ${r.taskId} · ${r.title}。${r.input}`,
      targetMetrics:source?.targetMetrics ?? [], reviewSnippet:source?.reviewSnippet ?? null,
      timeline:[{time:'刚刚',author:PROFILE_NAME,tag:'问题建单',content:`已关联模拟任务 ${r.id} 和执行证据。`}],
    }
    setTasks(prev => [track(item),...prev])
    setRuns(prev => prev.map(x => x.id === r.id ? {...x,issueId:id} : x))
    openTask(id)
  }
  function summary(items:typeof tasks) {
    const label = workType==='REQ'?'Version Plan':'DTS'
    const lines = items.map(t => ['## ' + t.id + ' · ' + t.title, workStage(t) + ' · ' + t.assignee, t.spec,
      t.personal.due && '计划日期 ' + t.personal.due,
      t.personal.next && '下一步 ' + t.personal.next,
      t.personal.wait && '等待 ' + t.personal.wait,
      ...t.timeline.map(e=>'- '+e.time+' · '+e.tag+' · '+e.content),
      ...runs.filter(r => r.taskId === t.id || r.issueId === t.id).map(r => '- ' + r.id + ' ' + r.title + ' · ' + r.events.at(-1)?.message)].filter(Boolean).join('\n'))
    saveFile(label+'.md', '# ' + label + ' · 本地汇总\n\n' + lines.join('\n\n'))
  }
  const found = [
    ...(['chat','workflow'] as const).map(k => ({title:pages[k][0] + ' · ' + (k==='chat'?'Chat':'Workflow'), action:()=>go(k)})),
    ...(['version-plan','dts'] as const).map(k=>({title:pages[k][0],action:()=>go(k)})),
    ...tools.map(k => ({title:workflows[k] + (k==='graphify' ? ' · 代码架构' : ''),action:()=>go(k)})),
    ...allTasks.map(t => ({title:t.id + ' · ' + t.title, action:()=>openTask(t.id)})),
    ...runs.map(r => ({title:r.id + ' · ' + r.title, action:()=>openRun(r.id)})),
    ...skills.map(s => ({title:s.name, action:()=>openSkill(s.id)})),
    ...DOCS_LIST.map(d => ({title:d.title, action:()=>showDoc(d.id)})),
  ].filter(row => row.title.toLowerCase().replaceAll(' ','').includes(query.trim().toLowerCase().replaceAll(' ','')))

  return <div data-page={page} className={`wb-shell ${expanded ? 'mobile-open' : ''} ${collapsed ? 'is-collapsed' : ''}`}>
    <BrandIntro/>
    {expanded && <div className="wb-shade" onClick={close}/>}
    <aside className="wb-side" inert={!!(popup || taskId || runId || skillId)}>
      <button aria-label="Frontier 射频工作台" className="wb-logo" onClick={() => go('home')}><img alt="" src="/frontier.svg"/><strong>Frontier</strong><span>RF</span></button>
      <nav>{groups.map(([section,items]) => <div key={section}>
        <small>{section}</small>
        {items.map(p => {
          const [label,Icon] = pages[p]
          const personal = p==='version-plan' || p==='dts' ? allTasks.filter(t=>mine(t) && t.type===(p==='dts'?'ISS':'REQ')) : []
          return <button key={p} title={label} aria-label={label} aria-current={page === p ? 'page' : undefined} onClick={() => go(p)}>
            <Icon size={18}/><span>{label}</span>{personal.length>0 && <b data-unread={personal.some(t=>t.personal.unread)}>{personal.length}</b>}{p === 'runs' && count + reviews.running + sdd.running + graphify.running > 0 && <b>{count + reviews.running + sdd.running + graphify.running}</b>}
          </button>
        })}
      </div>)}</nav>
      <div className="wb-profile"><b aria-hidden="true">{PROFILE_NAME[0]}</b><div>{PROFILE_NAME}<small>射频算法工程师</small></div></div>
    </aside>
    <div className="wb-body" inert={!!(popup || taskId || runId || skillId || expanded)}>
      <header className="wb-bar">
        <div className="wb-inline">
          <button className="wb-icon wide-menu" aria-label="收起或展开导航" onClick={() => collapse(!collapsed)}><PanelLeft size={18}/></button>
          <button className="wb-icon small-menu" aria-label="打开导航" onClick={() => expand(true)}><Menu size={20}/></button>
          <span className="wb-crumb"><FolderGit2 size={16}/>射频研发 <ChevronRight size={14}/></span><strong>{pages[page][0]}</strong>
        </div>
        <div className="wb-tools">
          <button className="wb-search" aria-label="搜索" onClick={() => setPopup('search')}><Search size={16}/><span>搜索 PR、DTS、运行、资料</span><kbd>Ctrl K</kbd></button>
          {!workType && !['review', 'sdd', 'graphify', 'dt', 'fir'].includes(page) && <Environment env={env} set={setEnv}/>}
          <button className="wb-icon" aria-label="查看待办" onClick={() => setPopup('inbox')}><Bell size={18}/><TaskCount runs={runs}/></button>
        </div>
      </header>
      <main className="wb-main">
        {quota && <div className="panel-note">浏览器存储空间不足，当前修改仅在本页生效。</div>}
        {page === 'home' && <Cover runs={runs} open={openRun} visit={go}/>}
        <TaskContext.Provider value={tasks}>
          <Activity mode={page==='chat'?'visible':'hidden'}>
            <Chat open={openDraft} plan={planFromChat} showTask={openTask}/>
          </Activity>
          <Activity mode={page==='workflow'?'visible':'hidden'}>
            <Planner key={intent.id} intent={intent.text} taskIds={tasks.map(t=>t.id)} open={openDraft}/>
          </Activity>
        </TaskContext.Provider>
        {(page === 'dashboard' || page === 'runs') && <>
          <div className="wb-title">
            <div className="wb-inline"><h1>{page === 'dashboard' ? '研发工作台' : '运行中心'}</h1>
              {page === 'dashboard' ? <span className="demo-mark"><FlaskConical size={13}/>模拟模式</span> : <Running runs={runs} reviews={reviews.running + sdd.running + graphify.running}/>}
            </div>
            <div className="wb-inline">
              <button className="wb-btn" onClick={() => setPopup('task')}><SquarePlus size={15}/>新建 PR / DTS</button>
              <button className="wb-btn primary" onClick={() => {setPickerTask(''); setPopup('picker')}}><Plus size={17}/>发起任务</button>
            </div>
          </div>
          {page === 'dashboard' ? <Dashboard runs={runs} open={openRun} showPa={showPa} more={() => go('runs')}/> :
            <><SddList runs={sdd.data?.runs??[]} center/><ReviewList runs={reviews.data?.runs??[]} center/><DtList reports={dtReports} center/><GraphifyList runs={graphify.data?.runs??[]} center/><RunTable runs={runs} open={openRun}/></>}
        </>}
        {page==='review'&&<ReviewPage key={reviewId+initialTask} id={reviewId} service={reviews} dt={dt} tasks={tasks} initial={initialTask} copy={copy}/>}
        {page==='sdd'&&<SddPage key={sddId+initialTask} id={sddId} service={sdd} tasks={tasks} initial={initialTask} copy={copy}/>}
        {page==='graphify'&&<GraphifyPage key={graphifyId+initialTask} id={graphifyId} service={graphify} tasks={tasks} initial={initialTask} copy={copy} visit={go}/>}
        {page==='dt'&&<DtPage key={initialTask} id={dtId} dt={dt} tasks={tasks} initial={initialTask} copy={copy} visit={go} reports={dtReports} onSaveReports={setDtReports}/>}
        {page === 'fir' &&
          <FvtoolPage studio={firStudio} initialTaps={taps} copy={copy} notify={notify}
            onNavigate={studio => {
              const hash = studio ? '#fir/studio' : '#fir'
              if (location.hash !== hash) history.pushState(null, '', hash)
              setFirStudio(studio)
              window.scrollTo(0, 0)
            }}/>}
        {page === 'board' &&
          <Setup key={page + initialTask + preset?.id + taps} kind="board" tasks={tasks} initialTask={initialTask} env={env} start={start} runs={runs} open={openRun} preset={preset} taps={taps}/>}
        {(page === 'cp' || page === 'logs') &&
          <AnalysisPage key={page + initialTask + preset?.id} kind={page} runs={runs} taskId={initialTask} preset={preset}
            env={env} start={start} open={openRun} visit={go}/>}
        {page === 'dts' && dtsTransitionId ? (
          <DtsTransitionWorkspace
            key={dtsTransitionId}
            dtsNo={dtsTransitionId}
            reviews={reviews.online ? reviews.data : undefined}
            dtRuns={dt.online ? dt.data?.runs : undefined}
            copy={copy}
            notify={notify}
            onBack={leaveDtsTransition}
            onAfterSaveDraft={id => setDtsDraftFlags(prev => ({ ...prev, [id]: true }))}
            onAfterExecute={id => {
              setDtsDraftFlags(prev => ({ ...prev, [id]: false }))
              void dts.refresh()
            }}
          />
        ) : workType && <TasksModule key={workType} type={workType} tasks={allTasks.filter(t=>t.type===workType)}
          summary={summary} change={change} open={openTask} create={()=>setPopup('task')} copy={copy}
          onOpenTransition={openDtsTransition}
          dtsStatus={workType === 'ISS' ? { online: dts.online, loading: dts.loading, error: dts.error, onRefresh: dts.refresh } : undefined}/>}
        {page === 'pa' && <><div className="wb-title"><h1>PA 曲线分析</h1><span className="demo-mark">模拟诊断</span></div>
          {initialTask && <div className="panel-note">本次诊断将关联 {initialTask}<button className="wb-link" onClick={()=>setInitialTask('')}>取消指定</button></div>}
          <PaAnalyzerModule datasets={datasets} setDatasets={setDatasets} selectedId={pa} setSelectedId={setPa} onShowToast={notify} onOpenLinkedTask={openTask}
            onDiagnose={d => start({kind:'pa', env, title:'DPD 异常定位', dataset:d.id, input:d.name, taskId:initialTask || d.linkedTaskId || ''})}/>
        </>}
        {page === 'guide' && <WorkflowModule stages={WORKFLOW_STAGES} selectedStageId={stage} setSelectedStageId={setStage} tasks={tasks} skills={skills} checkedChecklist={checklist}
          onToggleChecklist={k=>setChecklist(prev=>({...prev,[k]:!prev[k]}))} onOpenTask={openTask} onOpenSkill={openSkill} onJumpDoc={showDoc} onTriggerLink={cmd => copy(cmd)}/>}
        {page === 'docs' && <DocsModule docs={DOCS_LIST} selectedTag={tag} setSelectedTag={setTag} selectedDocId={doc} setSelectedDocId={setDoc} onCopyCode={v=>copy(v)}/>}
        {page === 'skills' && <SkillsModule skills={skills} category={category} setCategory={setCategory} onToggleEnabled={toggleSkill} onOpenDrawer={openSkill} onCopyCmd={v=>copy(v)} onOpenNewModal={()=>setPopup('skill')}/>}
      </main>
    </div>
    {popup === 'picker' && <Picker select={choose} close={close}/>}
    {popup === 'task' && <NewTaskModal initialType={workType} nextIds={{REQ:nextId('REQ'),ISS:nextId('ISS')}} stages={WORKFLOW_STAGES} paDatasets={datasets} onClose={close} onCreate={t=>{setTasks([track(t),...tasks]);openTask(t.id)}}/>}
    {popup === 'skill' && <NewSkillModal stages={WORKFLOW_STAGES} onClose={close} onCreate={s=>{setSkills([s,...skills]);openSkill(s.id)}}/>}
    {activeTask && (activeTask.source === 'dts' ? (
      <DtsDetailDrawer
        key={activeTask.id}
        task={activeTask}
        close={close}
        copy={copy}
        change={change}
        onOpenTransition={openDtsTransition}
        onUpdateDraftFlag={(id, hasDraft) => setDtsDraftFlags(prev => (prev[id] === hasDraft ? prev : { ...prev, [id]: hasDraft }))}
      />
    ) : (
      <TaskDetail task={activeTask} key={activeTask.id} tasks={tasks} initial={editing}
        skills={skills.filter(s=>s.enabled)} dataset={datasets.find(d=>d.id===activeTask.linkedPaId)}
        runs={runs.filter(r=>r.taskId===taskId || r.issueId===taskId)} openRun={openRun} start={startSkill} remote={env==='linux'}
        links={[
          ...(sdd.data?.runs??[]).filter(r=>r.task_id===taskId).map(r=>({href:'#sdd/'+r.id,title:'SDD · '+r.title})),
          ...(reviews.data?.runs??[]).filter(r=>r.task===taskId).map(r=>({href:'#review/'+r.id,title:'MR !'+r.iid+' · '+r.title})),
          ...dtReports.filter(r=>r.task_id===taskId).map(r=>({href:'#dt/'+r.id,title:'DT · '+r.title})),
          ...(graphify.data?.runs??[]).filter(r=>r.task_id===taskId).map(r=>({href:'#graphify/'+r.id,title:'Graphify · '+r.project})),
        ]}
        close={close} change={change} open={openTask} copy={copy} launch={kind=>go(kind,taskId)}
        relate={(other,link)=>setTasks(prev=>relate(prev,taskId,other,link))}
        save={(mode,text,status)=>setTasks(prev=>prev.map(t=>t.id===taskId?record(t,mode,text,status):t))}/>
    ))}
    {skill && <SkillContractDrawer skill={skill} onClose={close} onToggleEnabled={()=>toggleSkill(skillId)} onToggleRule={id=>setSkills(skills.map(s=>s.id===skillId ? {...s,rules:s.rules.map(r=>r.id===id ? {...r,enabled:!r.enabled}:r)}:s))} onCopy={copy}/>}
    {run && <RunDetail key={run.id} run={run} close={close} task={tasks.find(t=>t.id===run.taskId)}
      action={a=>setRuns(prev=>prev.map(r=>r.id===run.id ? decide(r,a,Date.now()):r))}
      issue={title=>issue(run,title)} taskLink={openTask} dataLink={showPa} logs={()=>go('logs',run.taskId,run)}
      edit={()=>{if(run.kind!=='skill'){setEnv(run.env);go(run.kind,run.taskId,run)}}}
      retry={()=>{
        if(run.skillId && !skills.some(s=>s.id===run.skillId && s.enabled)) return notify('请先启用对应 Skill')
        if(run.kind==='board' && runs.some(r=>r.kind==='board' && r.env===run.env && r.input.split(' · ')[0]===run.input.split(' · ')[0] && ['running','waiting'].includes(r.phase))) return notify('该单板已有待处理任务')
        start({ kind:run.kind, env:run.env, input:run.input, title:run.title, taskId:run.taskId, fir:run.fir, dataset:run.dataset, analysis:run.analysis, skillId:run.skillId, retryOf:run.id })
      }}/>}
    {(popup === 'search' || popup === 'inbox') && <div className="wb-overlay" onClick={close}>
      <div className="wb-modal" role="dialog" onClick={e=>e.stopPropagation()}>
        <div className="wb-row"><h2>{popup === 'search' ? '全局搜索' : '通知中心'}</h2><button className="wb-icon" aria-label="关闭" onClick={close}><X size={17}/></button></div>
        {popup==='inbox' ? <Inbox runs={runs} open={openRun} full/> :
          <div className="wb-form wb-history">
            <input autoFocus placeholder="搜索 PR、DTS、工具、运行、Skill 或资料" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter') found[0]?.action()}}/>
            {found.map(row=><button key={row.title} onClick={row.action}>{row.title}<ChevronRight size={15}/></button>)}
            {!found.length && <p>没有匹配结果</p>}
          </div>}
      </div>
    </div>}
    {toast && <div role="status" className="wb-toast"><Check size={16}/>{toast}</div>}
  </div>
}
