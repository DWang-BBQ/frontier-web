import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, ChevronRight, CircleAlert, CircleCheck,
  Copy, Download, ExternalLink, FileCode2, FolderTree, GitFork, Hash, LayoutGrid, SlidersHorizontal, LoaderCircle,
  Network, RefreshCw, Route, Search, ShieldCheck, Square, Workflow, X,
} from 'lucide-react'
import type { WorkbenchTask } from '../data'
import { saveFile } from '../reports'
import { useClock } from '../useClock'
import { graphifyApi, portable, type GraphifyService } from './api'
import { CommunityOverview } from './CommunityOverview'
import { FocusFlowCanvas } from './FocusFlowCanvas'
import { GraphCanvas } from './GraphCanvas'
import { LaunchComposer } from '../ComposerFrame'
import { GraphTrace } from './GraphTrace'
import {
  COMMUNITY_COLORS, CONFIDENCE_LABELS, ENGINE_LABELS, MODE_LABELS, RELATION_LABELS, RUN_STATES,
  functionGraph, localGraphQuery, neighborsOf, pickInitialNode, sampleGraphRun,
  type GraphData, type GraphifyMode, type GraphifyRun, type GraphifyRunSummary, type GraphQueryResult,
} from './model'
import '../development.css'
import './graphify.css'

export function GraphifyList({ runs, center = false }: { runs: GraphifyRunSummary[]; center?: boolean }) {
  const [all, setAll] = useState(false)
  if (!runs.length) return null
  const limit = center ? 3 : 5
  return <section className={'gf gf-list' + (center ? ' center' : '')}>
    <header>
      <h2>{center ? 'Graphify 架构图谱' : '最近的图谱快照'}</h2>
      {runs.length > limit && <button type="button" onClick={() => setAll(!all)}>{all ? '收起' : '查看全部 ' + runs.length}<ChevronDown size={13}/></button>}
    </header>
    {runs.slice(0, all ? undefined : limit).map(run => <a key={run.id} href={'#graphify/' + run.id}>
      <GitFork size={16}/>
      <code>{run.stats ? run.stats.nodes + ' 节点' : '—'}</code>
      <span>
        {run.project}{run.subpath ? ' / ' + run.subpath : ''}
        <small>{ENGINE_LABELS[run.engine] || MODE_LABELS[run.mode]}{run.stats ? ` · ${run.stats.edges} 关系 · ${run.stats.communities} 分组` : ''}</small>
      </span>
      <span>{RUN_STATES[run.status]}{run.status === 'running' && run.stage ? ' · ' + run.stage : ''}</span>
      <time>{new Date(run.started).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
      <ChevronRight size={15}/>
    </a>)}
  </section>
}

function StartGraphify({ service: s, tasks, initial }: { service: GraphifyService; tasks: WorkbenchTask[]; initial: string }) {
  const projects = Object.keys(s.data?.projects ?? {})
  const [selectedProject, setProject] = useState('')
  const [subpath, setSubpath] = useState('')
  const [mode, setMode] = useState<GraphifyMode>('auto')
  const [forceRebuild, setForceRebuild] = useState(false)
  const [ticket, setTicket] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const project = selectedProject && projects.includes(selectedProject) ? selectedProject : (projects[0] ?? '')
  const projInfo = project ? s.data?.projects[project] : undefined
  const blocked = portable ? '单文件版可完整体验下方射频示例图谱。真实仓库构图请在本机工作台中打开。'
    : s.loading ? '正在连接本机 Graphify 服务…'
    : !s.online ? '未连接本机服务。启动后可优先调用本地 Graphify CLI 或自动回退静态分析。'
    : !project ? '请先在 review.local.json 中配置本机项目，然后重启服务。'
    : !projInfo?.valid ? '项目目录不可用，请检查 review.local.json 中的 repo_path。'
    : mode === 'cli' && !s.data?.cli ? '本机未安装 graphify CLI，可切回「自动」使用内置静态分析。'
    : mode === 'existing' && !projInfo.has_existing ? '该仓库下暂无 graphify-out/graph.json，请先构建或切换模式。' : ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (blocked || busy) return
    setBusy(true); setError('')
    try {
      await s.launch({ project, subpath: subpath.trim(), mode, force_rebuild: forceRebuild, task_id: ticket })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="gf rf-launch-page">
    <header className="workflow-lead">
      <div>
        <p>Graphify</p>
        <h1>读懂架构，<strong>再动一行代码<span>。</span></strong></h1>
      </div>
      <GraphTrace/>
    </header>

    <form onSubmit={submit} className="rf-launch">
      <LaunchComposer icon={<FolderTree size={18}/>} disabled={!!blocked} busy={busy} hint={blocked || undefined}
        action={busy ? '启动中' : mode === 'existing' || (mode === 'auto' && projInfo?.has_existing && !forceRebuild && !subpath.trim()) ? '加载图谱' : '构建图谱'}>
        <input type="text" aria-label="仓库子目录" value={subpath}
          onChange={e => { setSubpath(e.target.value); setError('') }}
          placeholder="输入子目录，留空分析整个仓库"/>
      </LaunchComposer>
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
          <SlidersHorizontal size={15}/>{MODE_LABELS[mode]}
          <ChevronDown size={13}/>
          <select aria-label="构建引擎" value={mode} onChange={e => setMode(e.target.value as GraphifyMode)}>
            {(Object.keys(MODE_LABELS) as GraphifyMode[]).map(k =>
              <option key={k} value={k}>{MODE_LABELS[k]}</option>)}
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

        {mode === 'auto' && projInfo?.has_existing && <label className="gf-check">
          <input type="checkbox" checked={forceRebuild} onChange={e => setForceRebuild(e.target.checked)}/>
          强制重建
        </label>}

      </div>
    </form>

    {blocked ? <div className="gf-hint" role="status">
      {s.loading ? <LoaderCircle size={14} className="gf-spin"/> : <CircleAlert size={14}/>}
      {blocked}
      {!portable && !s.loading && <button type="button" onClick={s.refresh}>重新连接</button>}
    </div> : <p className="gf-hint">
      <CircleCheck size={14}/>
      {s.data?.cli ? '本机 Graphify CLI 可用' : '内置静态分析可用 · 支持 C、C++、Python 和 TypeScript'}
      {projInfo?.has_existing && ' · 已找到本地图谱'}
    </p>}

    {error && <p className="gf-error" role="alert"><CircleAlert size={14}/>{error}</p>}

    <GraphifyList runs={s.data?.runs ?? []}/>

    <section className="gf-example">
      <h2>示例图谱</h2>
      <a href="#graphify/example">
        <GitFork size={16}/><code>{sampleGraphRun.stats?.nodes} 节点</code>
        <span>
          <strong>{sampleGraphRun.project} · 射频 DPD 与节能控制架构</strong>
          <small>{sampleGraphRun.stats?.communities} 个分组 · {sampleGraphRun.stats?.edges} 条关系</small>
        </span>
        <span>查看示例<ArrowUpRight size={15}/></span>
      </a>
    </section>

    <details className="gf-help">
      <summary>如何启用本机 Graphify CLI 或直读已有图谱？</summary>
      <p>在 <code>rf-demo</code> 下运行 <code>python -m bridge.service</code> 即可立即使用内置静态分析（无需额外安装）。如需启用开源 Graphify 的多语言 Tree-sitter 引擎，运行 <code>uv tool install graphifyy</code>；若已在 Codex/Claude 中用 Skill 跑过 <code>/graphify .</code> 生成 <code>graphify-out/graph.json</code>，本页会自动识别并优先加载。</p>
    </details>
  </div>
}

function BuildProgress({ run, online, onCancel }: { run: GraphifyRun; online: boolean; onCancel: () => Promise<void> }) {
  const now = useClock(run.status === 'running')
  const elapsed = Math.max(0, Math.floor((now - run.started) / 1000))
  const [stopping, setStopping] = useState(false)
  return <section className="gf-progress">
    <h2>
      <LoaderCircle size={17} className="gf-spin"/>
      {run.stage || '正在解析代码架构'}
      <code>{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</code>
    </h2>
    <p>{online ? '正在本机分析模块依赖与分组结构，可离开页面或从运行中心追踪。' : '本地服务连接中断，正在重试…'}</p>
    {run.logs.length > 0 && <ol>{run.logs.map((line, i) => <li key={i}>{line}</li>)}</ol>}
    <button type="button" className="gf-ghost" disabled={stopping || !online} onClick={async () => {
      setStopping(true)
      try { await onCancel() } finally { setStopping(false) }
    }}><Square size={12}/>停止构建</button>
  </section>
}

interface WorkspaceProps {
  run: GraphifyRun
  graph: GraphData
  demo: boolean
  service: GraphifyService
  copy: (v: string, msg?: string) => void
  visit: (page: 'sdd' | 'review' | 'dt', taskId: string) => void
}

function GraphWorkspace({ run, graph: files, demo, service, copy, visit }: WorkspaceProps) {
  const functions = useMemo(() => functionGraph(files), [files])
  type View = 'functions' | 'flow' | 'wall' | 'map' | 'report'
  const [viewMode, setViewMode] = useState<View>(functions.edges.length ? 'functions' : 'flow')
  const isFunction = viewMode === 'functions'
  const isFlow = isFunction || viewMode === 'flow'
  const graph = isFunction ? functions : files
  const initialId = pickInitialNode(graph)
  const queryVersion = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const [allBridges, setAllBridges] = useState(false)
  const [selectedId, setSelectedId] = useState(initialId)
  const [trail, setTrail] = useState<string[]>(() => (initialId ? [initialId] : []))
  const [communityFilter, setCommunityFilter] = useState('')
  const [extractedOnly, setExtractedOnly] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [pathOpen, setPathOpen] = useState(false)
  const [pathSource, setPathSource] = useState(initialId)
  const [pathTarget, setPathTarget] = useState(() => graph.edges.find(e => e.source === initialId)?.target
    ?? graph.god_nodes.find(g => g.id !== initialId)?.id ?? graph.nodes.at(-1)?.id ?? '')
  const [queryResult, setQueryResult] = useState<GraphQueryResult | null>(null)
  const [queryBusy, setQueryBusy] = useState(false)
  const [queryErr, setQueryErr] = useState('')

  const nodeMap = useMemo(() => new Map(graph.nodes.map(n => [n.id, n])), [graph.nodes])
  const commMap = useMemo(() => new Map(graph.communities.map((c, idx) => [c.id, { ...c, color: COMMUNITY_COLORS[idx % COMMUNITY_COLORS.length] }])), [graph.communities])
  const focus = nodeMap.get(selectedId) ?? graph.nodes[0]
  const { upstream, downstream } = useMemo(
    () => {
      const edges = focus ? neighborsOf(graph, focus.id) : { upstream: [], downstream: [] }
      const visible = (e: GraphData['edges'][number]) =>
        nodeMap.has(e.source) && nodeMap.has(e.target) && (!extractedOnly || e.confidence === 'EXTRACTED')
      return { upstream: edges.upstream.filter(visible), downstream: edges.downstream.filter(visible) }
    }, [graph, focus, nodeMap, extractedOnly],
  )

  const highlightNodes = useMemo(() => new Set(queryResult?.node_ids ?? []), [queryResult])
  const highlightEdges = useMemo(() => {
    const set = new Set<string>()
    for (const e of queryResult?.edges ?? []) {
      set.add(`${e.source}→${e.target}·${e.relation}`)
      set.add(`${e.source}→${e.target}`)
    }
    return set
  }, [queryResult])

  const searchHits = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    if (!q) return []
    const pool = viewMode === 'wall' ? [...functions.nodes, ...files.nodes] : graph.nodes
    return pool.filter(n =>
      n.label.toLowerCase().includes(q) ||
      n.source_file.toLowerCase().includes(q) ||
      n.symbols.some(s => s.toLowerCase().includes(q)),
    ).slice(0, 8)
  }, [graph.nodes, searchTerm, files, functions, viewMode])

  function selectNode(id: string) {
    setSelectedId(id)
    setTrail(prev => {
      const idx = prev.indexOf(id)
      if (idx >= 0) return prev.slice(0, idx + 1)
      return [...prev, id].slice(-7)
    })
  }

  function resetQuery() {
    queryVersion.current++
    setQueryBusy(false)
    setQueryResult(null)
    setQueryErr('')
  }

  function changeView(view: View, id?: string) {
    const next = view === 'functions' ? functions : files
    const sameFile = focus?.source_file && next.nodes.find(n => n.source_file === focus.source_file)
    const target = id ?? (next === graph ? selectedId : sameFile ? sameFile.id : pickInitialNode(next))
    resetQuery()
    setPathOpen(false)
    if (view === 'wall') setExtractedOnly(false)
    setSearchTerm('')
    setCommunityFilter('')
    setSelectedId(target)
    setTrail(target ? [target] : [])
    setPathSource(target)
    setPathTarget(next.edges.find(e => e.source === target && e.target !== target)?.target
      ?? next.nodes.find(n => n.id !== target)?.id ?? '')
    setViewMode(view)
  }

  function focusFunction(id: string) {
    heading.current?.scrollIntoView({ block: 'nearest' })
    changeView('functions', id)
  }

  function locate(id: string, fn: boolean) {
    if (viewMode === 'wall') return changeView(fn ? 'functions' : 'flow', id)
    resetQuery()
    if (!pathOpen) setPathSource(id)
    setSearchTerm('')
    setCommunityFilter('')
    selectNode(id)
  }

  async function runQuery(kind: 'bfs' | 'path' | 'explain', opts: { query?: string; source?: string; target?: string; depth?: number }) {
    resetQuery()
    const version = queryVersion.current
    if (isFunction || demo || extractedOnly) {
      const scope = extractedOnly ? { ...graph, edges: graph.edges.filter(e => e.confidence === 'EXTRACTED') } : graph
      setQueryResult(localGraphQuery(scope, kind, opts))
      return
    }
    setQueryBusy(true)
    try {
      const result = await service.query(run.id, { kind, level: 'file', ...opts })
      if (queryVersion.current === version) setQueryResult(result)
    } catch (err) {
      if (queryVersion.current === version) setQueryErr((err as Error).message)
    } finally {
      if (queryVersion.current === version) setQueryBusy(false)
    }
  }

  function traceBridge(src: string, dst: string) {
    heading.current?.scrollIntoView({ block: 'nearest' })
    if (!isFunction && viewMode !== 'map') setViewMode('flow')
    setCommunityFilter('')
    setPathOpen(true)
    setPathSource(src)
    setPathTarget(dst)
    selectNode(src)
    void runQuery('path', { source: src, target: dst })
  }

  function focusInFlow(id: string) {
    heading.current?.scrollIntoView({ block: 'nearest' })
    changeView('flow', id)
  }

  function openCommunityMap(cid: string) {
    heading.current?.scrollIntoView({ block: 'nearest' })
    changeView('map', files.nodes.find(n => n.community === cid)?.id)
    setCommunityFilter(cid)
  }

  const st = files.stats

  return <>
    <header className="gf-hero">
      <h1 ref={heading}>{graph.repo}</h1>
      <details className="gf-meta">
        <summary title="查看图谱来源">
          <span>{functions.nodes.length} 个函数</span>
          <span>{functions.edges.length} 条调用</span>
          <span>{st.files} 个文件</span>
          <span>{st.communities} 个分组</span>
          <ChevronDown size={13}/>
        </summary>
        <div>
          <strong>{ENGINE_LABELS[graph.engine] || graph.engine}</strong>
          {run.subpath && <code>{run.subpath}</code>}
          {run.task_id && <code>{run.task_id}</code>}
          <p>{graph.source_note}</p>
          {st.raw_nodes && st.raw_nodes > st.nodes ? st.raw_nodes + ' 个原始节点 · ' : ''}
          {functions.edges.length} 条函数调用 · {st.confidence.EXTRACTED} 条文件关系经源码确证
        </div>
      </details>
    </header>

    <div className="dev-bar">
      <div className="dev-tabs" role="group" aria-label="图谱视图">
        <button type="button" aria-pressed={isFunction} onClick={() => changeView('functions')}>
          <Workflow size={15}/>函数调用
        </button>
        <button type="button" aria-pressed={viewMode === 'flow'} onClick={() => changeView('flow')}>
          <FileCode2 size={15}/>文件依赖
        </button>
        <button type="button" aria-pressed={viewMode === 'wall'} onClick={() => changeView('wall')}>
          <LayoutGrid size={15}/>模块分组
        </button>
        <button type="button" aria-pressed={viewMode === 'map'} onClick={() => changeView('map')}>
          <Network size={15}/>全局图谱
        </button>
        <button type="button" aria-pressed={viewMode === 'report'} onClick={() => changeView('report')}>
          结构报告<ArrowUpRight size={13}/>
        </button>
      </div>
      {viewMode !== 'report' && <div className="gf-controls">
        <form className="gf-search" onSubmit={e => {
          e.preventDefault()
          if (searchHits.length) locate(searchHits[0].id, searchHits[0].file_type === 'function')
          else if (searchTerm.trim()) void runQuery('bfs', { query: searchTerm.trim(), depth: 2 })
        }}>
          <Search size={15}/>
          <input type="search" aria-label="定位模块、文件或函数" value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)} placeholder="搜索文件或函数"/>
          {searchTerm && <button type="button" aria-label="清除搜索" onClick={() => {
            setSearchTerm('')
            if (queryResult?.kind === 'bfs') resetQuery()
          }}><X size={13}/></button>}
        </form>
        {viewMode !== 'wall' && <button type="button" className="gf-pill gf-filter"
          aria-label="仅源码确证" title="仅显示源码确证的关系" aria-pressed={extractedOnly}
          onClick={() => { resetQuery(); setExtractedOnly(!extractedOnly) }}><ShieldCheck size={15}/>{extractedOnly && '仅确证'}</button>}
        {viewMode !== 'wall' && graph.nodes.length > 0 && <button type="button" className="gf-pill" aria-expanded={pathOpen}
          onClick={() => setPathOpen(!pathOpen)}>
          <Route size={14}/>路径追踪
        </button>}
      </div>}
    </div>

    {viewMode !== 'report' ? <section className="gf-map-section">
      {searchHits.length > 0 && <div className="gf-hit-bar" role="group" aria-label="匹配节点">
        <span>匹配结果</span>
        {searchHits.map(hit => <button key={hit.file_type + hit.id} type="button"
          className={hit.id === focus?.id ? 'active' : undefined}
          title={hit.source_file} onClick={() => locate(hit.id, hit.file_type === 'function')}>
          {hit.label}{hit.file_type === 'function' && ' · ' + hit.source_file.split('/').pop()}
        </button>)}
      </div>}

      {pathOpen && <div className="gf-path-bar">
        <label>起点
          <select aria-label="路径起点" value={pathSource} onChange={e => { resetQuery(); setPathSource(e.target.value) }}>
            {graph.nodes.map(n => <option key={n.id} value={n.id}>{n.label} · {n.source_file || n.id}{n.source_location && ' · ' + n.source_location}</option>)}
          </select>
        </label>
        <ArrowRight size={14}/>
        <label>终点
          <select aria-label="路径终点" value={pathTarget} onChange={e => { resetQuery(); setPathTarget(e.target.value) }}>
            {graph.nodes.map(n => <option key={n.id} value={n.id}>{n.label} · {n.source_file || n.id}{n.source_location && ' · ' + n.source_location}</option>)}
          </select>
        </label>
        <button type="button" className="gf-cta-sm" disabled={queryBusy || !pathSource || !pathTarget}
          onClick={() => traceBridge(pathSource, pathTarget)}>
          {queryBusy ? '计算中…' : extractedOnly ? '查找确证路径' : '查找最短路径'}
        </button>
      </div>}

      {queryErr && <p className="gf-error" role="alert"><CircleAlert size={14}/>{queryErr}</p>}
      {queryResult && !(isFlow && queryResult.kind === 'path' && queryResult.found && queryResult.node_ids.length > 1) && <div className="gf-query-banner" role="status">
        <span>{queryResult.summary}</span>
        <button type="button" onClick={resetQuery}><X size={13}/>清除</button>
      </div>}

      {isFunction && !functions.edges.length && <p className="gf-empty-note">
        未收录函数调用边。请重新运行内置静态分析或加载包含函数调用的 Graphify 图谱。
      </p>}
      {!isFunction && !graph.nodes.length && <p className="gf-empty-note">没有可展示的模块，请检查分析目录和图谱来源。</p>}
      {viewMode === 'wall' && files.truncated > 0 && <p className="gf-hint">全局图谱仅展示 {files.nodes.length} 个节点，函数调用保留全部已解析的关系。</p>}
      {isFlow && focus && <FocusFlowCanvas
        key={viewMode + focus.id}
        fileFunctions={isFunction ? [] : functions.nodes.filter(n => n.source_file === focus.source_file)}
        onFocusFunction={focusFunction}
        graph={graph} focus={focus} upstream={upstream} downstream={downstream}
        extractedOnly={extractedOnly} trail={trail} pathResult={queryResult}
        onSelect={id => {
          heading.current?.scrollIntoView({ block: 'nearest' })
          selectNode(id)
        }} onCopy={copy} onClearPath={resetQuery}
        onSetPathSource={id => { resetQuery(); setPathOpen(true); setPathSource(id) }}
        onTraceToNode={id => {
          resetQuery(); setPathOpen(true); setPathTarget(id)
          if (pathSource && pathSource !== id) traceBridge(pathSource, id)
        }}
        onVisit={visit} taskId={run.task_id}
      />}

      {viewMode === 'wall' && <CommunityOverview
        graph={files} functions={functions} onFocusFunction={focusFunction}
        onFocusNode={focusInFlow} onOpenCommunityMap={openCommunityMap}
      />}

      {viewMode === 'map' && <>
        <div className="gf-communities" role="group" aria-label="分组筛选">
          <button type="button" className={'gf-comm' + (!communityFilter ? ' active' : '')}
            onClick={() => setCommunityFilter('')}>全部分组 <small>{st.nodes}</small></button>
          {graph.communities.map((c, idx) => <button key={c.id} type="button"
            className={'gf-comm' + (communityFilter === c.id ? ' active' : '')}
            onClick={() => setCommunityFilter(communityFilter === c.id ? '' : c.id)}>
            <i style={{ background: COMMUNITY_COLORS[idx % COMMUNITY_COLORS.length] }}/>
            {c.label} <small>{c.count}</small>
          </button>)}
        </div>

        <div className="gf-studio">
          <GraphCanvas graph={graph} selectedId={focus?.id ?? ''} communityFilter={communityFilter}
            extractedOnly={extractedOnly} searchTerm={searchTerm}
            highlightNodes={highlightNodes} highlightEdges={highlightEdges}
            onSelect={selectNode}/>

          {focus && <aside className="gf-inspector" aria-label="节点详情">
            <div className="gf-insp-head">
              <span className="gf-insp-comm">
                <i style={{ background: commMap.get(focus.community)?.color ?? '#191a18' }}/>
                {commMap.get(focus.community)?.label ?? focus.community}
              </span>
              <span className="gf-insp-deg">入 {focus.in_degree} · 出 {focus.out_degree}</span>
            </div>
            <h2>{focus.label}</h2>
            <button type="button" className="gf-file-path" title="复制文件路径"
              onClick={() => copy(focus.source_file || focus.id, '已复制路径')}>
              <FileCode2 size={13}/>
              <code>{focus.source_file || focus.id}{focus.source_location ? ':' + focus.source_location : ''}</code>
              <Copy size={12}/>
            </button>
            {focus.note && <p className="gf-insp-note">{focus.note}</p>}

            <button type="button" className="gf-cta-sm" style={{ marginTop: 12, alignSelf: 'flex-start' }}
              onClick={() => changeView('flow')}>
              <Workflow size={13}/>查看文件依赖
            </button>

            {focus.symbols.length > 0 && <div className="gf-insp-sec">
              <h3>关键符号 <small>{focus.symbols.length}</small></h3>
              <div className="gf-symbols">
                {focus.symbols.map(sym => <code key={sym}>{sym}()</code>)}
              </div>
            </div>}

            <div className="gf-insp-sec">
              <h3>上游引用 <small>{upstream.length}</small></h3>
              {!upstream.length ? <p className="gf-empty-note">无直接上游引用</p> : <div className="gf-rel-list">
                {upstream.slice(0, 8).map(e => {
                  const peer = nodeMap.get(e.source)
                  if (!peer) return null
                  return <button key={e.source + e.relation} type="button" onClick={() => selectNode(peer.id)}>
                    <span>{peer.label}</span>
                    <small>{RELATION_LABELS[e.relation] || e.relation} · {CONFIDENCE_LABELS[e.confidence]}</small>
                    <ChevronRight size={13}/>
                  </button>
                })}
              </div>}
            </div>

            <div className="gf-insp-sec">
              <h3>下游依赖 <small>{downstream.length}</small></h3>
              {!downstream.length ? <p className="gf-empty-note">无直接下游依赖</p> : <div className="gf-rel-list">
                {downstream.slice(0, 8).map(e => {
                  const peer = nodeMap.get(e.target)
                  if (!peer) return null
                  return <button key={e.target + e.relation} type="button" onClick={() => selectNode(peer.id)}>
                    <span>{peer.label}</span>
                    <small>{RELATION_LABELS[e.relation] || e.relation} · {CONFIDENCE_LABELS[e.confidence]}</small>
                    <ChevronRight size={13}/>
                  </button>
                })}
              </div>}
            </div>

            <div className="gf-insp-links">
              <button type="button" onClick={() => visit('sdd', focus.task || run.task_id)}>SDD 开发<ArrowUpRight size={13}/></button>
              <button type="button" onClick={() => visit('review', focus.task || run.task_id)}>Review<ArrowUpRight size={13}/></button>
              <button type="button" onClick={() => visit('dt', focus.task || run.task_id)}>DT 门禁<ArrowUpRight size={13}/></button>
            </div>
          </aside>}
        </div>
      </>}
    </section> : <section className="gf-report">
      <div className="gf-sec">
        <h2>核心模块 <small>{graph.god_nodes.length}</small></h2>
        <div className="gf-rows">
          {graph.god_nodes.map((g, i) => <button key={g.id} type="button" className="gf-row-btn" onClick={() => focusInFlow(g.id)}>
            <code>#{i + 1}</code>
            <span><strong>{g.label}</strong><small>{g.source_file || g.id}</small></span>
            <span className="gf-row-meta">入 {g.in_degree} · 出 {g.out_degree} · 总度 {g.degree}</span>
            <ChevronRight size={14}/>
          </button>)}
        </div>
      </div>

      <div className="gf-sec">
        <h2>模块分组 <small>{graph.communities.length}</small></h2>
        <div className="gf-rows">
          {graph.communities.map((c, idx) => <div key={c.id} className="gf-comm-row">
            <span className="gf-comm-tag"><i style={{ background: COMMUNITY_COLORS[idx % COMMUNITY_COLORS.length] }}/>{c.label}</span>
            <span className="gf-comm-nodes">
              {c.top_nodes.map(nid => {
                const node = nodeMap.get(nid)
                return <button key={nid} type="button" onClick={() => focusInFlow(nid)}>{node?.label ?? nid}</button>
              })}
            </span>
            <small>{c.count} 模块 · 内聚 {Math.round(c.cohesion * 100)}%</small>
          </div>)}
        </div>
      </div>

      {graph.bridges.length > 0 && <div className="gf-sec">
        <h2>跨组关系 <small>{graph.bridges.length}</small></h2>
        <div className="gf-rows">
          {graph.bridges.slice(0, allBridges ? undefined : 5).map((b, i) => <button key={i} type="button" className="gf-row-btn" onClick={() => traceBridge(b.source, b.target)}>
            <code>{CONFIDENCE_LABELS[b.confidence]}</code>
            <span>
              <strong>{b.source_label} → {b.target_label}</strong>
              <small>{b.source_community} → {b.target_community} · {RELATION_LABELS[b.relation] || b.relation}</small>
            </span>
            <span className="gf-row-meta">追踪路径</span>
            <ArrowUpRight size={14}/>
          </button>)}
        </div>
        {graph.bridges.length > 5 && <button className="gf-ghost" aria-expanded={allBridges} onClick={() => setAllBridges(!allBridges)}>
          {allBridges ? '收起' : '展开全部关系'}<ChevronDown size={13}/>
        </button>}
      </div>}

      <div className="gf-sec">
        <div className="gf-sec-head">
          <h2>完整 GRAPH_REPORT.md</h2>
          <button type="button" className="gf-ghost" onClick={() => copy(graph.report_md, '已复制架构报告')}><Copy size={13}/>复制 Markdown</button>
        </div>
        <details><summary className="gf-ghost">查看原文<ChevronDown size={13}/></summary><pre className="gf-report-pre">{graph.report_md}</pre></details>
      </div>
    </section>}
  </>
}

interface PageProps {
  service: GraphifyService
  id: string
  tasks: WorkbenchTask[]
  initial: string
  copy: (v: string, msg?: string) => void
  visit: (page: 'sdd' | 'review' | 'dt', taskId: string) => void
}

export function GraphifyPage({ service: s, id, tasks, initial, copy, visit }: PageProps) {
  const demo = id === 'example'
  const [run, setRun] = useState<GraphifyRun | null>(() => (demo ? sampleGraphRun : null))
  const [loadErr, setLoadErr] = useState('')
  const [rebuilding, setRebuilding] = useState(false)
  const summaryUpdated = s.data?.runs.find(r => r.id === id)?.updated

  const reload = useCallback(async () => {
    if (!id || demo) return
    try {
      const detail = await s.detail(id)
      setLoadErr('')
      setRun(detail)
    } catch (err) {
      setLoadErr((err as Error).message)
    }
  }, [id, demo, s])

  useEffect(() => {
    if (!id || demo) return
    queueMicrotask(() => void reload())
  }, [id, demo, summaryUpdated, reload, s.online])

  if (!id) return <StartGraphify service={s} tasks={tasks} initial={initial}/>

  if (!run) {
    return <div className="gf rf-launch-page">
      <a href="#graphify" className="gf-ghost"><ArrowLeft size={15}/>全部图谱</a>
      <p className="gf-hint">{loadErr || (s.loading ? '正在读取图谱快照…' : !s.online ? '请连接本机 Graphify 服务。' : '找不到这次图谱快照。')}</p>
    </div>
  }

  async function rebuild() {
    if (!run || demo || rebuilding) return
    setRebuilding(true)
    try {
      await s.launch({ project: run.project, subpath: run.subpath, mode: run.mode, force_rebuild: true, task_id: run.task_id })
    } catch (err) {
      setLoadErr((err as Error).message)
    } finally {
      setRebuilding(false)
    }
  }

  return <div className="gf gf-detail">
    <div className="gf-toolbar">
      <a href="#graphify"><ArrowLeft size={15}/>全部图谱</a>
      {demo ? <span>离线示例</span> : <>
        {run.files.includes('graph.html') && <a href={`${graphifyApi}/${run.id}/preview`} target="_blank" rel="noreferrer">
          <ExternalLink size={14}/>原生 graph.html
        </a>}
        {run.status !== 'running' && <button type="button" disabled={rebuilding || !s.online} onClick={rebuild}>
          <RefreshCw size={13}/>{rebuilding ? '启动中' : '重新构建'}
        </button>}
      </>}
      {(demo || run.files.length > 0) && <details className="gf-menu">
        <summary><Download size={14}/>导出<ChevronDown size={12}/></summary>
        <div>
          {demo ? <>
            <button type="button" onClick={() => saveFile('graph.json', JSON.stringify(sampleGraphRun.graph, null, 2))}>graph.json</button>
            <button type="button" onClick={() => saveFile('GRAPH_REPORT.md', sampleGraphRun.graph!.report_md)}>GRAPH_REPORT.md</button>
          </> : run.files.map(name => <a key={name} href={`${graphifyApi}/${run.id}/files/${encodeURIComponent(name)}`} download>{name}</a>)}
        </div>
      </details>}
    </div>

    {loadErr && <p className="gf-error" role="alert"><CircleAlert size={14}/>{loadErr}</p>}

    {run.status === 'running'
      ? <BuildProgress run={run} online={s.online} onCancel={() => s.cancel(run.id)}/>
      : run.graph
        ? <GraphWorkspace key={run.id + '-' + run.updated} run={run} graph={run.graph} demo={demo} service={s} copy={copy} visit={visit}/>
        : <section className="gf-progress">
          <h2>{run.project}{run.subpath ? ' / ' + run.subpath : ''}</h2>
          <p className="gf-error"><CircleAlert size={15}/>{run.error || '本次图谱未生成有效数据。'}</p>
        </section>}
  </div>
}
