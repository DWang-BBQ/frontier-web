export type GraphifyMode = 'auto' | 'cli' | 'static' | 'existing'
export type GraphifyStatus = 'running' | 'completed' | 'failed' | 'cancelled'
export type Confidence = 'EXTRACTED' | 'INFERRED' | 'AMBIGUOUS'

export const MODE_LABELS: Record<GraphifyMode, string> = {
  auto: '自动（优先本地 CLI）',
  existing: '读取已有 graphify-out',
  cli: '强制调用本机 CLI',
  static: '内置静态分析',
}

export const ENGINE_LABELS: Record<string, string> = {
  'graphify-cli': '本机 Graphify CLI',
  'graphify-existing': '仓库已有 graphify-out',
  'static-ast': '内置静态分析',
  example: '离线示例',
}

export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  EXTRACTED: '源码确证',
  INFERRED: '语义推断',
  AMBIGUOUS: '待确认',
}

export const RELATION_LABELS: Record<string, string> = {
  calls: '调用',
  imports_from: '引入',
  depends_on: '依赖',
  documents: '文档说明',
  references: '语义引用',
  contains: '包含',
}

export const RUN_STATES: Record<GraphifyStatus, string> = {
  running: '构建中',
  completed: '已完成',
  failed: '构建失败',
  cancelled: '已停止',
}

export const COMMUNITY_COLORS = [
  '#191a18',
  '#c44314',
  '#297052',
  '#3759a8',
  '#8d5a20',
  '#664c8f',
] as const

export interface GraphNode {
  id: string
  label: string
  file_type: string
  language: string
  source_file: string
  source_location: string
  community: string
  symbol: string
  symbols: string[]
  symbol_count?: number
  note: string
  call_score?: number
  shared?: boolean
  task?: string
  in_degree: number
  out_degree: number
  degree: number
  x: number
  y: number
}

export interface GraphEdge {
  source: string
  target: string
  relation: string
  confidence: Confidence
  weight: number
}

export interface GraphCommunity {
  id: string
  label: string
  count: number
  cohesion: number
  top_nodes: string[]
  depends_on?: { id: string; label: string; count: number }[]
}

export interface GraphGodNode {
  id: string
  label: string
  source_file: string
  community: string
  degree: number
  in_degree: number
  out_degree: number
}

export interface GraphBridge {
  source: string
  target: string
  source_label: string
  target_label: string
  source_community: string
  target_community: string
  relation: string
  confidence: Confidence
}

export interface GraphStats {
  nodes: number
  total_nodes: number
  raw_nodes?: number
  raw_edges?: number
  edges: number
  communities: number
  files: number
  languages: Record<string, number>
  confidence: Record<Confidence, number>
}

export interface CallGraph {
  nodes: Pick<GraphNode, 'id' | 'label' | 'source_file' | 'source_location' | 'community'>[]
  edges: GraphEdge[]
  community_labels?: Record<string, string>
}

// Reuse the navigation and path controls, keeping the two node ID spaces separate.
export function functionGraph(files: GraphData): GraphData {
  const calls = files.call_graph
  const owners = new Map(files.nodes.map(n => [n.source_file, n]))
  const nodes: GraphNode[] = (calls?.nodes ?? []).map(fn => ({
    ...fn, label: fn.label + '()', file_type: 'function', language: owners.get(fn.source_file)?.language ?? '',
    task: owners.get(fn.source_file)?.task, symbol: fn.label, symbols: [], note: '',
    degree: 0, in_degree: 0, out_degree: 0, x: 0, y: 0, call_score: 0,
  }))
  const byId = new Map(nodes.map(n => [n.id, n]))
  const edges = (calls?.edges ?? []).filter(e => e.relation === 'calls' && byId.has(e.source) && byId.has(e.target))
  for (const edge of edges) {
    const src = byId.get(edge.source)!
    const dst = byId.get(edge.target)!
    src.out_degree++
    dst.in_degree++
    if (src.community === dst.community) src.call_score = (src.call_score ?? 0) + 1
  }
  for (const n of nodes) {
    n.degree = n.in_degree + n.out_degree
    n.shared = n.in_degree >= 4 && !n.out_degree
    // Prefer internal orchestration, then entry points. Cap fan-out and fan-in.
    n.call_score = 2 * Math.min(n.call_score ?? 0, 5) + Math.min(n.out_degree, 5)
      + (n.in_degree && n.out_degree ? 3 : 0) + (n.in_degree && !n.shared ? 1 : 0)
  }
  nodes.sort(byCallPriority)
  return { ...files, level: 'function', nodes, edges, god_nodes: [], bridges: [] }
}

export function byCallPriority(a: GraphNode, b: GraphNode) {
  return Number(!!a.shared) - Number(!!b.shared) || (b.call_score ?? 0) - (a.call_score ?? 0)
    || a.label.localeCompare(b.label)
}

// Grow one bounded, cycle-free chain around a representative function.
// Every displayed arrow must be backed by the exact directed pair.
export function moduleChains(graph: GraphData) {
  const up = new Map<string, GraphEdge[]>()
  const down = new Map<string, GraphEdge[]>()
  for (const n of graph.nodes) {
    up.set(n.id, [])
    down.set(n.id, [])
  }
  for (const e of graph.edges) {
    up.get(e.target)?.push(e)
    down.get(e.source)?.push(e)
  }
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  const chains = new Map<string, GraphNode[]>()
  const considered = new Map<string, number>()
  const scores = new Map<string, number>()
  for (const anchor of graph.nodes) {
    const count = considered.get(anchor.community) ?? 0
    if (count >= 24 || !anchor.degree || anchor.shared) continue
    considered.set(anchor.community, count + 1)
    const chain = [anchor]
    const extend = (before: boolean) => {
      const tip = before ? chain[0] : chain[chain.length - 1]
      const edges = (before ? up : down).get(tip.id) ?? []
      const choices = edges.map(edge => ({ node: byId.get(before ? edge.source : edge.target)!, edge }))
        .filter(c => c.node.community === anchor.community && !c.node.shared && !chain.includes(c.node))
        .sort((a, b) => Number(b.edge.confidence === 'EXTRACTED') - Number(a.edge.confidence === 'EXTRACTED')
          || byCallPriority(a.node, b.node))
      if (!choices.length) return false
      if (before) chain.unshift(choices[0].node)
      else chain.push(choices[0].node)
      return true
    }
    while (chain.length < 6) {
      const grew = extend(true)
      if (chain.length === 6 || (!extend(false) && !grew)) break
    }
    const score = chain.length * 4 + new Set(chain.map(n => n.source_file)).size
      + chain.reduce((sum, n) => sum + Math.min(5, n.call_score ?? 0), 0)
    if (chain.length > 1 && score > (scores.get(anchor.community) ?? 0)) {
      scores.set(anchor.community, score)
      chains.set(anchor.community, chain)
    }
  }
  return chains
}

export interface GraphData {
  call_graph?: CallGraph
  level?: 'function'
  layout_version?: number
  repo: string
  engine: string
  source_note: string
  truncated: number
  aggregated?: boolean
  stats: GraphStats
  communities: GraphCommunity[]
  god_nodes: GraphGodNode[]
  bridges: GraphBridge[]
  nodes: GraphNode[]
  edges: GraphEdge[]
  report_md: string
}

export interface GraphifyRunSummary {
  id: string
  project: string
  subpath: string
  task_id: string
  mode: GraphifyMode
  engine: string
  status: GraphifyStatus
  stage: string
  error: string
  stats: GraphStats | null
  started: number
  ended: number | null
  updated: number
  files: string[]
}

export interface GraphifyRun extends GraphifyRunSummary {
  schema_version: 'graphify.v1'
  source_note: string
  logs: string[]
  graph: GraphData | null
}

export interface GraphifyProjectInfo {
  profile: string
  valid: boolean
  has_existing: boolean
  existing_files: string[]
  existing_updated: number | null
}

export interface GraphifySnapshot {
  cli: boolean
  cli_label: string
  projects: Record<string, GraphifyProjectInfo>
  runs: GraphifyRunSummary[]
}

export interface GraphQueryResult {
  kind: 'bfs' | 'path' | 'explain'
  found?: boolean
  directed?: boolean
  node_ids: string[]
  edges: GraphEdge[]
  summary: string
}

export function pickInitialNode(graph: GraphData): string {
  const skip = /(?:^|\/)(?:package\.json|package-lock\.json|pyproject\.toml|__init__\.py|tsconfig[^/]*\.json)$/i
  const preferred = graph.god_nodes.find(g => !skip.test(g.source_file || g.label))
  return preferred?.id ?? graph.god_nodes[0]?.id ?? graph.nodes[0]?.id ?? ''
}

export function neighborsOf(graph: GraphData, nodeId: string) {
  const upstream = graph.edges
    .filter(e => e.target === nodeId)
    .sort((a, b) => b.weight - a.weight || a.source.localeCompare(b.source))
  const downstream = graph.edges
    .filter(e => e.source === nodeId)
    .sort((a, b) => b.weight - a.weight || a.target.localeCompare(b.target))
  return { upstream, downstream }
}

export function localGraphQuery(
  graph: GraphData,
  kind: 'bfs' | 'path' | 'explain',
  opts: { query?: string; source?: string; target?: string; depth?: number },
): GraphQueryResult {
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  const outAdj = new Map<string, GraphEdge[]>()
  const inAdj = new Map<string, GraphEdge[]>()
  const undir = new Map<string, Array<{ next: string; edge: GraphEdge }>>()
  for (const id of byId.keys()) {
    outAdj.set(id, [])
    inAdj.set(id, [])
    undir.set(id, [])
  }
  for (const e of graph.edges) {
    outAdj.get(e.source)?.push(e)
    inAdj.get(e.target)?.push(e)
    undir.get(e.source)?.push({ next: e.target, edge: e })
    undir.get(e.target)?.push({ next: e.source, edge: e })
  }

  const resolve = (ref?: string) => {
    const key = (ref ?? '').trim()
    if (!key) return ''
    if (byId.has(key)) return key
    if (graph.level === 'function') {
      const matches = graph.nodes.filter(n => n.symbol === key.replace(/\(\)$/, ''))
      return matches.length === 1 ? matches[0].id : ''
    }
    const low = key.toLowerCase()
    for (const n of graph.nodes) {
      if (n.label.toLowerCase() === low || n.source_file.toLowerCase() === low) return n.id
    }
    for (const n of graph.nodes) {
      if (n.label.toLowerCase().includes(low) || n.source_file.toLowerCase().includes(low)) return n.id
    }
    return ''
  }

  if (kind === 'path') {
    const src = resolve(opts.source)
    const dst = resolve(opts.target)
    if (!src || !dst) return { kind: 'path', found: false, directed: false, node_ids: [], edges: [], summary: '请同时选择有效的起点与终点节点。' }
    if (src === dst) return { kind: 'path', found: true, directed: true, node_ids: [src], edges: [], summary: `起点与终点均为 ${byId.get(src)!.label}。` }

    const runBfs = (directed: boolean) => {
      const queue = [src]
      const parents = new Map<string, { prev: string; edge: GraphEdge }>()
      for (const cur of queue) {
        const nexts = directed
          ? (outAdj.get(cur) ?? []).map(edge => ({ next: edge.target, edge }))
          : (undir.get(cur) ?? [])
        for (const { next, edge } of nexts) {
          if (next === src || parents.has(next)) continue
          parents.set(next, { prev: cur, edge })
          if (next === dst) {
            const nodes = [dst]
            const edges: GraphEdge[] = []
            let step = dst
            while (step !== src) {
              const parent = parents.get(step)!
              edges.push(parent.edge)
              nodes.push(parent.prev)
              step = parent.prev
            }
            return { nodes: nodes.reverse(), edges: edges.reverse() }
          }
          queue.push(next)
        }
      }
      return null
    }

    const directedHit = runBfs(true)
    const hit = directedHit ?? (graph.level === 'function' ? null : runBfs(false))
    if (!hit) {
      return {
        kind: 'path', found: false, directed: false, node_ids: [src, dst], edges: [],
        summary: graph.level === 'function'
          ? `未找到从 ${byId.get(src)!.label} 到 ${byId.get(dst)!.label} 的有向调用链。`
          : `${byId.get(src)!.label} 与 ${byId.get(dst)!.label} 之间暂无连通路径。`,
      }
    }
    const chain = hit.nodes.map(id => byId.get(id)!.label).join(' → ')
    return {
      kind: 'path', found: true, directed: !!directedHit, node_ids: hit.nodes, edges: hit.edges,
      summary: `共 ${hit.edges.length} 跳（${graph.level === 'function' ? '函数调用链' : directedHit ? '有向依赖链' : '无向连通路径'}）：${chain}`,
    }
  }

  if (kind === 'explain') {
    const id = resolve(opts.source || opts.query)
    const node = byId.get(id)
    if (!node) return { kind: 'explain', node_ids: [], edges: [], summary: '未找到要解析的节点。' }
    const ups = inAdj.get(id) ?? []
    const downs = outAdj.get(id) ?? []
    return {
      kind: 'explain',
      node_ids: [id, ...ups.map(e => e.source), ...downs.map(e => e.target)],
      edges: [...ups, ...downs],
      summary: `${node.label}（${node.source_file}）：上游 ${ups.length} 处引用，下游 ${downs.length} 处依赖。${node.note}`,
    }
  }

  const term = (opts.query ?? '').trim().toLowerCase()
  if (!term) return { kind: 'bfs', node_ids: [], edges: [], summary: '请输入节点名、文件路径或符号关键词。' }
  const seeds = graph.nodes.filter(n =>
    n.label.toLowerCase().includes(term) ||
    n.source_file.toLowerCase().includes(term) ||
    n.note.toLowerCase().includes(term) ||
    n.symbols.some(s => s.toLowerCase().includes(term))
  ).map(n => n.id)
  if (!seeds.length) return { kind: 'bfs', node_ids: [], edges: [], summary: `图谱中未匹配到「${opts.query}」。` }
  const maxDepth = Math.max(1, Math.min(3, opts.depth ?? 2))
  const seen = new Set(seeds)
  const queue = seeds.map(id => ({ id, dist: 0 }))
  for (const { id, dist } of queue) {
    if (dist >= maxDepth) continue
    for (const { next } of undir.get(id) ?? []) {
      if (!seen.has(next)) {
        seen.add(next)
        queue.push({ id: next, dist: dist + 1 })
      }
    }
  }
  const subEdges = graph.edges.filter(e => seen.has(e.source) && seen.has(e.target))
  return {
    kind: 'bfs',
    node_ids: [...seen],
    edges: subEdges,
    summary: `命中 ${seeds.length} 个核心节点，${maxDepth} 跳邻域共关联 ${seen.size} 个节点、${subEdges.length} 条关系。`,
  }
}

const sampleNodes: GraphNode[] = [
  {
    id: 'src/rf/rf_service.c', label: 'rf_service.c', file_type: 'code', language: 'c',
    source_file: 'src/rf/rf_service.c', source_location: 'L42', community: 'c0',
    symbol: 'rf_apply_config', symbols: ['rf_apply_config', 'rf_set_band', 'rf_query_status'],
    note: '射频总控入口：接收频段与功率配置，协调状态机与信号处理通路。',
    in_degree: 1, out_degree: 3, degree: 4, x: 155, y: 175,
  },
  {
    id: 'src/fsm/dpd_fsm.c', label: 'dpd_fsm.c', file_type: 'code', language: 'c',
    source_file: 'src/fsm/dpd_fsm.c', source_location: 'L188', community: 'c0',
    symbol: 'fsm_transition', symbols: ['fsm_transition', 'fsm_on_overdrive', 'fsm_fallback_bypass'],
    note: 'DPD 自适应控制状态机，负责 Overdrive 冻结、超时回退与系数切换协调。',
    task: 'ISS-048', in_degree: 3, out_degree: 3, degree: 6, x: 355, y: 145,
  },
  {
    id: 'src/fm/pimc/pimc_exit.c', label: 'pimc_exit.c', file_type: 'code', language: 'c',
    source_file: 'src/fm/pimc/pimc_exit.c', source_location: 'L84', community: 'c0',
    symbol: 'PimcEnergyExit', symbols: ['PimcEnergyExit', 'OmPimcIpcConflictCheck'],
    note: 'PIMC 节能退出控制：短锁占位检查 IPC 冲突并闭合同步失败与 ACK 超时清理。',
    task: 'REQ-019', in_degree: 1, out_degree: 2, degree: 3, x: 255, y: 315,
  },
  {
    id: 'src/dsp/rf_path.c', label: 'rf_path.c', file_type: 'code', language: 'c',
    source_file: 'src/dsp/rf_path.c', source_location: 'L64', community: 'c1',
    symbol: 'rf_process_block', symbols: ['rf_process_block', 'cfr_apply_clip', 'dpd_eval_gmp'],
    note: '基带信号处理主通路，串联 CFR 削峰与 GMP 预失真核计算。',
    in_degree: 1, out_degree: 3, degree: 4, x: 525, y: 315,
  },
  {
    id: 'src/dpd/dpd_lut_update.c', label: 'dpd_lut_update.c', file_type: 'code', language: 'c',
    source_file: 'src/dpd/dpd_lut_update.c', source_location: 'L142', community: 'c1',
    symbol: 'dpd_commit_lut_bank', symbols: ['dpd_commit_lut_bank', 'dpd_stage_coeff', 'wait_hw_ack'],
    note: '双缓冲乒乓 LUT 管理器，在硬件同步窗内提交定点系数并等待 ACK。',
    task: 'REQ-012', in_degree: 3, out_degree: 2, degree: 5, x: 615, y: 155,
  },
  {
    id: 'src/dpd/thermal_comp.c', label: 'thermal_comp.c', file_type: 'code', language: 'c',
    source_file: 'src/dpd/thermal_comp.c', source_location: 'L68', community: 'c1',
    symbol: 'update_thermal_env', symbols: ['update_thermal_env', 'reset_thermal_lpf'],
    note: 'GaN 沟道热记忆一阶低通补偿支路，修正高温突发前 2 ms ACLR 漂移。',
    task: 'ISS-045', in_degree: 1, out_degree: 1, degree: 2, x: 475, y: 465,
  },
  {
    id: 'src/rf/feedback.c', label: 'feedback.c', file_type: 'code', language: 'c',
    source_file: 'src/rf/feedback.c', source_location: 'L95', community: 'c2',
    symbol: 'rf_capture_read', symbols: ['rf_capture_read', 'fb_align_delay'],
    note: '反馈通道采集与分数倍时延对齐，向自适应迭代提供观测窗口。',
    in_degree: 1, out_degree: 1, degree: 2, x: 705, y: 445,
  },
  {
    id: 'src/hal/rf_reg.c', label: 'rf_reg.c', file_type: 'code', language: 'c',
    source_file: 'src/hal/rf_reg.c', source_location: 'L28', community: 'c2',
    symbol: 'reg_write', symbols: ['reg_write', 'reg_read', 'hw_poll_ready'],
    note: '硬件抽象层核心枢纽：封装底层逻辑配置读写、轮询超时与硬件安全旁路。',
    in_degree: 4, out_degree: 1, degree: 5, x: 845, y: 245,
  },
  {
    id: 'src/hal/xhac_ipc.c', label: 'xhac_ipc.c', file_type: 'code', language: 'c',
    source_file: 'src/hal/xhac_ipc.c', source_location: 'L112', community: 'c2',
    symbol: 'XhacSendIpc', symbols: ['XhacSendIpc', 'XhacAckCallback'],
    note: '跨核 XHAC IPC 驱动，禁止在自旋锁临界区内调用。',
    in_degree: 2, out_degree: 1, degree: 3, x: 815, y: 415,
  },
  {
    id: 'src/hal/pa_guard.c', label: 'pa_guard.c', file_type: 'code', language: 'c',
    source_file: 'src/hal/pa_guard.c', source_location: 'L54', community: 'c2',
    symbol: 'trigger_safe_fallback', symbols: ['trigger_safe_fallback', 'pa_overdrive_isr'],
    note: '过载保护中断与功放安全回退旁路，异常时立即降回直通保护 PA。',
    in_degree: 2, out_degree: 1, degree: 3, x: 785, y: 105,
  },
  {
    id: 'docs/feature/dpd_fsm.md', label: 'dpd_fsm.md', file_type: 'document', language: 'doc',
    source_file: 'docs/feature/dpd_fsm.md', source_location: 'L1', community: 'c3',
    symbol: '', symbols: [],
    note: 'DPD 状态机特性知识库：记录 WAIT_HW_FREEZE 超时约束与 8211/6229 平台差异。',
    in_degree: 0, out_degree: 2, degree: 2, x: 225, y: 475,
  },
  {
    id: 'docs/feature/pimc_energy_saving.md', label: 'pimc_energy_saving.md', file_type: 'document', language: 'doc',
    source_file: 'docs/feature/pimc_energy_saving.md', source_location: 'L1', community: 'c3',
    symbol: '', symbols: [],
    note: 'PIMC 节能退出特性文档：定义通道忙占位生命周期与 500 us ACK 超时契约。',
    in_degree: 0, out_degree: 2, degree: 2, x: 110, y: 370,
  },
]

const sampleEdges: GraphEdge[] = [
  { source: 'src/rf/rf_service.c', target: 'src/fsm/dpd_fsm.c', relation: 'calls', confidence: 'EXTRACTED', weight: 3 },
  { source: 'src/rf/rf_service.c', target: 'src/dsp/rf_path.c', relation: 'calls', confidence: 'EXTRACTED', weight: 2 },
  { source: 'src/rf/rf_service.c', target: 'src/fm/pimc/pimc_exit.c', relation: 'calls', confidence: 'EXTRACTED', weight: 2 },
  { source: 'src/fsm/dpd_fsm.c', target: 'src/dpd/dpd_lut_update.c', relation: 'calls', confidence: 'EXTRACTED', weight: 4 },
  { source: 'src/fsm/dpd_fsm.c', target: 'src/hal/rf_reg.c', relation: 'calls', confidence: 'EXTRACTED', weight: 2 },
  { source: 'src/fsm/dpd_fsm.c', target: 'src/hal/pa_guard.c', relation: 'calls', confidence: 'EXTRACTED', weight: 2 },
  { source: 'src/fm/pimc/pimc_exit.c', target: 'src/hal/xhac_ipc.c', relation: 'calls', confidence: 'EXTRACTED', weight: 3 },
  { source: 'src/fm/pimc/pimc_exit.c', target: 'src/hal/rf_reg.c', relation: 'imports_from', confidence: 'INFERRED', weight: 1 },
  { source: 'src/dsp/rf_path.c', target: 'src/dpd/dpd_lut_update.c', relation: 'imports_from', confidence: 'EXTRACTED', weight: 3 },
  { source: 'src/dsp/rf_path.c', target: 'src/dpd/thermal_comp.c', relation: 'calls', confidence: 'EXTRACTED', weight: 2 },
  { source: 'src/dsp/rf_path.c', target: 'src/rf/feedback.c', relation: 'calls', confidence: 'EXTRACTED', weight: 2 },
  { source: 'src/dpd/dpd_lut_update.c', target: 'src/hal/rf_reg.c', relation: 'calls', confidence: 'EXTRACTED', weight: 4 },
  { source: 'src/dpd/dpd_lut_update.c', target: 'src/hal/pa_guard.c', relation: 'calls', confidence: 'INFERRED', weight: 1 },
  { source: 'src/dpd/thermal_comp.c', target: 'src/dpd/dpd_lut_update.c', relation: 'references', confidence: 'AMBIGUOUS', weight: 1 },
  { source: 'src/rf/feedback.c', target: 'src/hal/rf_reg.c', relation: 'calls', confidence: 'EXTRACTED', weight: 2 },
  { source: 'src/hal/pa_guard.c', target: 'src/fsm/dpd_fsm.c', relation: 'calls', confidence: 'INFERRED', weight: 2 },
  { source: 'src/hal/rf_reg.c', target: 'src/hal/xhac_ipc.c', relation: 'depends_on', confidence: 'AMBIGUOUS', weight: 1 },
  { source: 'src/hal/xhac_ipc.c', target: 'src/rf/rf_service.c', relation: 'references', confidence: 'INFERRED', weight: 1 },
  { source: 'docs/feature/dpd_fsm.md', target: 'src/fsm/dpd_fsm.c', relation: 'documents', confidence: 'EXTRACTED', weight: 1 },
  { source: 'docs/feature/dpd_fsm.md', target: 'src/dpd/dpd_lut_update.c', relation: 'documents', confidence: 'INFERRED', weight: 1 },
  { source: 'docs/feature/pimc_energy_saving.md', target: 'src/fm/pimc/pimc_exit.c', relation: 'documents', confidence: 'EXTRACTED', weight: 1 },
  { source: 'docs/feature/pimc_energy_saving.md', target: 'src/hal/xhac_ipc.c', relation: 'references', confidence: 'INFERRED', weight: 1 },
]

const sampleCalls: CallGraph = {
  nodes: sampleNodes.flatMap(file => file.symbols.map(label => ({
    id: label, label, source_file: file.source_file, community: file.community,
    source_location: label === file.symbol ? file.source_location : '',
  }))),
  edges: [
    ['rf_apply_config', 'rf_set_band'],
    ['rf_set_band', 'fsm_transition'],
    ['rf_apply_config', 'rf_process_block'],
    ['rf_apply_config', 'PimcEnergyExit'],
    ['PimcEnergyExit', 'OmPimcIpcConflictCheck'],
    ['OmPimcIpcConflictCheck', 'XhacSendIpc'],
    ['fsm_transition', 'dpd_stage_coeff'],
    ['fsm_transition', 'reg_read'],
    ['fsm_on_overdrive', 'fsm_fallback_bypass'],
    ['fsm_fallback_bypass', 'trigger_safe_fallback'],
    ['dpd_stage_coeff', 'dpd_commit_lut_bank'],
    ['dpd_commit_lut_bank', 'wait_hw_ack'],
    ['wait_hw_ack', 'hw_poll_ready'],
    ['hw_poll_ready', 'reg_read'],
    ['dpd_commit_lut_bank', 'reg_write'],
    ['dpd_commit_lut_bank', 'trigger_safe_fallback', 'INFERRED'],
    ['pa_overdrive_isr', 'fsm_on_overdrive', 'INFERRED'],
    ['trigger_safe_fallback', 'reg_write'],
    ['rf_process_block', 'cfr_apply_clip'],
    ['rf_process_block', 'dpd_eval_gmp'],
    ['rf_process_block', 'rf_capture_read'],
    ['rf_process_block', 'update_thermal_env'],
    ['rf_capture_read', 'fb_align_delay'],
    ['rf_capture_read', 'reg_read'],
  ].map(([source, target, confidence]) => ({
    source, target, confidence: confidence ? 'INFERRED' : 'EXTRACTED', weight: 1, relation: 'calls',
  })),
}

export const sampleGraphData: GraphData = {
  call_graph: sampleCalls,
  repo: 'RF-Lab/rf_dpd_core',
  engine: 'example',
  source_note: '离线示例图谱 · 基于 Graphify 规范（12 节点 · 4 社区 · 含跨社区耦合与置信度标注）',
  truncated: 0,
  stats: {
    nodes: sampleNodes.length,
    total_nodes: sampleNodes.length,
    edges: sampleEdges.length,
    communities: 4,
    files: sampleNodes.length,
    languages: { c: 10, doc: 2 },
    confidence: {
      EXTRACTED: sampleEdges.filter(e => e.confidence === 'EXTRACTED').length,
      INFERRED: sampleEdges.filter(e => e.confidence === 'INFERRED').length,
      AMBIGUOUS: sampleEdges.filter(e => e.confidence === 'AMBIGUOUS').length,
    },
  },
  communities: [
    {
      id: 'c0', label: '控制与状态机', count: 3, cohesion: 0.42,
      top_nodes: ['src/fsm/dpd_fsm.c', 'src/rf/rf_service.c', 'src/fm/pimc/pimc_exit.c'],
      depends_on: [{ id: 'c2', label: '硬件抽象与保护', count: 4 }, { id: 'c1', label: 'DPD / CFR 信号通路', count: 2 }],
    },
    {
      id: 'c1', label: 'DPD / CFR 信号通路', count: 3, cohesion: 0.50,
      top_nodes: ['src/dpd/dpd_lut_update.c', 'src/dsp/rf_path.c', 'src/dpd/thermal_comp.c'],
      depends_on: [{ id: 'c2', label: '硬件抽象与保护', count: 3 }],
    },
    {
      id: 'c2', label: '硬件抽象与保护', count: 4, cohesion: 0.36,
      top_nodes: ['src/hal/rf_reg.c', 'src/hal/xhac_ipc.c', 'src/hal/pa_guard.c', 'src/rf/feedback.c'],
      depends_on: [{ id: 'c0', label: '控制与状态机', count: 2 }],
    },
    {
      id: 'c3', label: '特性知识库', count: 2, cohesion: 0.0,
      top_nodes: ['docs/feature/dpd_fsm.md', 'docs/feature/pimc_energy_saving.md'],
      depends_on: [{ id: 'c0', label: '控制与状态机', count: 2 }, { id: 'c1', label: 'DPD / CFR 信号通路', count: 1 }, { id: 'c2', label: '硬件抽象与保护', count: 1 }],
    },
  ],
  god_nodes: [
    { id: 'src/fsm/dpd_fsm.c', label: 'dpd_fsm.c', source_file: 'src/fsm/dpd_fsm.c', community: 'c0', degree: 6, in_degree: 3, out_degree: 3 },
    { id: 'src/dpd/dpd_lut_update.c', label: 'dpd_lut_update.c', source_file: 'src/dpd/dpd_lut_update.c', community: 'c1', degree: 5, in_degree: 3, out_degree: 2 },
    { id: 'src/hal/rf_reg.c', label: 'rf_reg.c', source_file: 'src/hal/rf_reg.c', community: 'c2', degree: 5, in_degree: 4, out_degree: 1 },
    { id: 'src/rf/rf_service.c', label: 'rf_service.c', source_file: 'src/rf/rf_service.c', community: 'c0', degree: 4, in_degree: 1, out_degree: 3 },
    { id: 'src/dsp/rf_path.c', label: 'rf_path.c', source_file: 'src/dsp/rf_path.c', community: 'c1', degree: 4, in_degree: 1, out_degree: 3 },
  ],
  bridges: [
    { source: 'src/fsm/dpd_fsm.c', target: 'src/dpd/dpd_lut_update.c', source_label: 'dpd_fsm.c', target_label: 'dpd_lut_update.c', source_community: '控制与状态机', target_community: 'DPD / CFR 信号通路', relation: 'calls', confidence: 'EXTRACTED' },
    { source: 'src/dpd/dpd_lut_update.c', target: 'src/hal/rf_reg.c', source_label: 'dpd_lut_update.c', target_label: 'rf_reg.c', source_community: 'DPD / CFR 信号通路', target_community: '硬件抽象与保护', relation: 'calls', confidence: 'EXTRACTED' },
    { source: 'src/fm/pimc/pimc_exit.c', target: 'src/hal/xhac_ipc.c', source_label: 'pimc_exit.c', target_label: 'xhac_ipc.c', source_community: '控制与状态机', target_community: '硬件抽象与保护', relation: 'calls', confidence: 'EXTRACTED' },
    { source: 'src/hal/pa_guard.c', target: 'src/fsm/dpd_fsm.c', source_label: 'pa_guard.c', target_label: 'dpd_fsm.c', source_community: '硬件抽象与保护', target_community: '控制与状态机', relation: 'calls', confidence: 'INFERRED' },
    { source: 'src/dpd/dpd_lut_update.c', target: 'src/hal/pa_guard.c', source_label: 'dpd_lut_update.c', target_label: 'pa_guard.c', source_community: 'DPD / CFR 信号通路', target_community: '硬件抽象与保护', relation: 'calls', confidence: 'INFERRED' },
    { source: 'src/hal/xhac_ipc.c', target: 'src/rf/rf_service.c', source_label: 'xhac_ipc.c', target_label: 'rf_service.c', source_community: '硬件抽象与保护', target_community: '控制与状态机', relation: 'references', confidence: 'INFERRED' },
  ],
  nodes: sampleNodes,
  edges: sampleEdges,
  report_md: `# Graphify 架构报告 · RF-Lab/rf_dpd_core

- 引擎：\`example\` ｜ 离线示例图谱（兼容 Graphify \`graphify-out/graph.json\` 规范）
- 规模：12 个节点 · 22 条关系 · 4 个社区 · 12 个源文件
- 关系置信度：源码确证 (EXTRACTED) 14 · 语义推断 (INFERRED) 6 · 待确认 (AMBIGUOUS) 2

## 1. 核心枢纽节点（God Nodes）

| 节点 | 文件路径 | 入度（被调用） | 出度（依赖） | 总度数 |
| --- | --- | --- | --- | --- |
| \`dpd_fsm.c\` | \`src/fsm/dpd_fsm.c\` | 3 | 3 | 6 |
| \`dpd_lut_update.c\` | \`src/dpd/dpd_lut_update.c\` | 3 | 2 | 5 |
| \`rf_reg.c\` | \`src/hal/rf_reg.c\` | 4 | 1 | 5 |
| \`rf_service.c\` | \`src/rf/rf_service.c\` | 1 | 3 | 4 |
| \`rf_path.c\` | \`src/dsp/rf_path.c\` | 1 | 3 | 4 |

## 2. 模块社区（Communities）

- **控制与状态机**（3 节点 · 内聚度 42%）：\`dpd_fsm.c\`、\`rf_service.c\`、\`pimc_exit.c\`
- **DPD / CFR 信号通路**（3 节点 · 内聚度 50%）：\`dpd_lut_update.c\`、\`rf_path.c\`、\`thermal_comp.c\`
- **硬件抽象与保护**（4 节点 · 内聚度 36%）：\`rf_reg.c\`、\`xhac_ipc.c\`、\`pa_guard.c\`、\`feedback.c\`
- **特性知识库**（2 节点）：\`dpd_fsm.md\`、\`pimc_energy_saving.md\`

## 3. 跨社区耦合关注点

- \`pa_guard.c\`（硬件抽象与保护） ⇄ \`dpd_fsm.c\`（控制与状态机）存在双向回调环，修改过载保护超时逻辑需重点跑 DT 门禁。
- \`pimc_exit.c\` → \`xhac_ipc.c\` 为跨核 IPC 边界，严禁在自旋锁临界区内调用。
- \`thermal_comp.c\` → \`dpd_lut_update.c\` 标记为 \`AMBIGUOUS\`，建议结合实测波形核对突发静音期清零链路。
`,
}

export const sampleGraphRun: GraphifyRun = {
  schema_version: 'graphify.v1',
  id: 'example',
  project: 'RF-Lab/rf_dpd_core',
  subpath: '',
  task_id: 'ISS-048',
  mode: 'auto',
  engine: 'example',
  source_note: sampleGraphData.source_note,
  status: 'completed',
  stage: '构建完成',
  logs: ['加载射频核心示例架构', '计算社区聚类与枢纽节点', '构建完成'],
  error: '',
  stats: sampleGraphData.stats,
  started: 0,
  ended: 1800,
  updated: 0,
  files: ['graph.json', 'GRAPH_REPORT.md'],
  graph: sampleGraphData,
}
