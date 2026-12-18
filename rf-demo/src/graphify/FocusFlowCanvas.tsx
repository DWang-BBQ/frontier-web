import { useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, Copy, FileCode2, Route, Search, X } from 'lucide-react'
import {
  CONFIDENCE_LABELS, RELATION_LABELS,
  type GraphData, type GraphEdge, type GraphNode, type GraphQueryResult,
} from './model'

interface Props {
  fileFunctions: GraphNode[]
  onFocusFunction: (id: string) => void
  graph: GraphData
  focus: GraphNode
  upstream: GraphEdge[]
  downstream: GraphEdge[]
  extractedOnly: boolean
  trail: string[]
  pathResult: GraphQueryResult | null
  onClearPath: () => void
  onSelect: (id: string) => void
  onCopy: (v: string, msg?: string) => void
  onSetPathSource: (id: string) => void
  onTraceToNode: (id: string) => void
  onVisit: (page: 'sdd' | 'review' | 'dt', taskId: string) => void
  taskId: string
}

const MAX_PER_SIDE = 5

function shortDir(path: string) {
  const idx = path.lastIndexOf('/')
  return idx > 0 ? path.slice(0, idx) : ''
}

type BranchProps = {
  isFunction: boolean
  side: 'up' | 'down'
  edges: GraphEdge[]
  nodes: Map<string, GraphNode>
  path: GraphEdge[]
  onSelect: Props['onSelect']
}

function Branch({ isFunction, side, edges, nodes, path, onSelect }: BranchProps) {
  const drawer = useRef<HTMLDialogElement>(null)
  const [search, setSearch] = useState<string | null>(null)
  const [hovered, setHovered] = useState<GraphEdge | null>(null)
  const up = side === 'up'
  const title = isFunction ? (up ? '调用方' : '被调函数') : (up ? '上游引用' : '下游依赖')
  const traced = (e: GraphEdge) => path.some(p => e.source === p.source && e.target === p.target && e.relation === p.relation)
  const ordered = path.length ? [...edges.filter(traced), ...edges.filter(e => !traced(e))] : edges
  const visible = ordered.slice(0, MAX_PER_SIDE)
  const matches = search === null ? [] : ordered.filter(e => {
    const peer = nodes.get(up ? e.source : e.target)!
    return [peer.label, peer.source_file, ...peer.symbols].join(' ').toLowerCase().includes(search.trim().toLowerCase())
  })
  const hot = (e: GraphEdge) => hovered ? e === hovered : path.length ? traced(e) : e === visible[0]

  return <section className={'gf-branch ' + side} aria-label={title}>
    <h3>{title} <small>{edges.length}</small></h3>
    {!visible.length && <p>暂无{title}</p>}
    {visible.length > 0 && <div className="gf-card-stack">
      {visible.map(e => {
        const peer = nodes.get(up ? e.source : e.target)!
        const relation = RELATION_LABELS[e.relation] || e.relation
        const confidence = CONFIDENCE_LABELS[e.confidence]
        return <button type="button" key={peer.id + e.relation} className="gf-peer-card"
          data-hot={hot(e)} data-conf={e.confidence}
          title={[peer.source_file || peer.id, relation, confidence].join(' · ')}
          onMouseEnter={() => setHovered(e)} onMouseLeave={() => setHovered(null)}
          onFocus={() => setHovered(e)} onBlur={() => setHovered(null)}
          onClick={() => onSelect(peer.id)}>
          <FileCode2 size={14}/>
          {isFunction ? <span className="gf-peer-fn">
            <code>{peer.label}</code><small>{peer.source_file.split('/').pop()}</small>
          </span> : <code>{peer.label}</code>}
          <small>{relation}{e.weight > 1 && ' × ' + e.weight}{e.confidence !== 'EXTRACTED' && ' · ' + (e.confidence === 'INFERRED' ? '推断' : '待确认')}</small>
        </button>
      })}
      {/* Each row includes equal top/bottom padding, so its midpoint is a wire endpoint. */}
      <svg className="gf-wires" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {visible.map((e, i) => {
          const y = (i + .5) * 100 / visible.length
          return <path key={i} data-hot={hot(e)} data-conf={e.confidence}
            vectorEffect="non-scaling-stroke" d={'M0 50 C56 50 44 ' + y + ' 100 ' + y}/>
        })}
      </svg>
    </div>}
    {edges.length > MAX_PER_SIDE && <>
      <button type="button" className="gf-more-btn" aria-haspopup="dialog" onClick={() => { setSearch(''); drawer.current?.showModal() }}>
        查看全部 {edges.length} 条{up ? '引用' : '依赖'}<ArrowUpRight size={13}/>
      </button>
      <dialog className="gf-peer-list" ref={drawer} aria-label={title} onClose={() => setSearch(null)}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            drawer.current?.close()
          }
        }}
        onClick={e => { if (e.target === e.currentTarget) drawer.current?.close() }}>
        <div>
          <header>
            <h2>{title} <small>{matches.length}</small></h2>
            <button type="button" aria-label="关闭列表" onClick={() => drawer.current?.close()}><X size={16}/></button>
          </header>
          <label className="gf-search"><Search size={15}/>
            <input type="search" placeholder="筛选文件或函数" aria-label="筛选文件或函数"
              value={search ?? ''} onChange={e => setSearch(e.target.value)}/>
          </label>
          <div className="gf-peer-results">
            {matches.map(e => {
              const peer = nodes.get(up ? e.source : e.target)!
              return <button type="button" key={peer.id + e.relation} onClick={() => {
                drawer.current?.close()
                onSelect(peer.id)
              }}>
                <span><code>{peer.label}</code><small>{peer.source_file || peer.id}</small></span>
                <span>{RELATION_LABELS[e.relation] || e.relation} × {e.weight}<small>{CONFIDENCE_LABELS[e.confidence]}</small></span>
              </button>
            })}
            {!matches.length && <p className="gf-empty-note">没有匹配的{title}。</p>}
          </div>
        </div>
      </dialog>
    </>}
  </section>
}

export function FocusFlowCanvas({
  fileFunctions, onFocusFunction, graph, focus, upstream, downstream, extractedOnly, trail, pathResult,
  onSelect, onCopy, onClearPath, onSetPathSource, onTraceToNode, onVisit, taskId,
}: Props) {
  const [details, setDetails] = useState(false)
  const [allSymbols, setAllSymbols] = useState(false)
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]))
  const community = graph.communities.find(c => c.id === focus.community)
  const path = pathResult?.kind === 'path' && pathResult.found ? pathResult.edges : []
  const isFunction = graph.level === 'function'
  const peers = { isFunction, nodes: nodeMap, path, onSelect }
  const file = focus.source_file || focus.id
  const location = file + (focus.source_location ? ':' + focus.source_location.replace(/^L(?=\d)/, '') : '')
  const symbols = [...new Set(focus.symbols)].filter(sym => !fileFunctions.some(fn => fn.symbol === sym))

  return <div className="gf-flow-wrap">
    {trail.length > 1 && <div className="gf-trail" aria-label="探索轨迹">
      <span>轨迹</span>
      {trail.map((nid, idx) => {
        const node = nodeMap.get(nid)
        if (!node) return null
        return <span key={nid + idx} className="gf-trail-step">
          {idx > 0 && <ArrowRight size={11}/>}
          <button type="button" aria-current={nid === focus.id ? 'page' : undefined} onClick={() => onSelect(nid)}>
            {node.label}
          </button>
        </span>
      })}
    </div>}

    {pathResult?.kind === 'path' && pathResult.found && pathResult.node_ids.length > 1 && <div className="gf-chain-strip">
      <div className="gf-chain-head">
        <strong>{isFunction ? '最短调用路径' : pathResult.directed ? '最短依赖路径' : '最短关联路径'}</strong>
        <span>{pathResult.edges.length} 跳 · {isFunction ? '有向调用链' : pathResult.directed ? '有向依赖链' : '无向关联路径'}</span>
        <button type="button" onClick={onClearPath}>清除路径</button>
      </div>
      <div className="gf-chain-nodes">
        {pathResult.node_ids.map((nid, idx) => {
          const node = nodeMap.get(nid)
          const edge = pathResult.edges[idx]
          if (!node) return null
          return <span key={nid + idx} className="gf-chain-hop">
            <button type="button" className={nid === focus.id ? 'active' : undefined} onClick={() => onSelect(nid)}>
              <strong>{node.label}</strong>
              <small>{isFunction ? node.source_file.split('/').pop() : shortDir(node.source_file)}</small>
            </button>
            {edge && <span className="gf-chain-arrow">
              <small>{edge.confidence === 'EXTRACTED' ? RELATION_LABELS[edge.relation] || edge.relation : CONFIDENCE_LABELS[edge.confidence]}</small>
              <ArrowRight size={13} style={edge.target === nid ? { transform: 'rotate(180deg)' } : undefined}/>
            </span>}
          </span>
        })}
      </div>
    </div>}

    <div className="gf-flow-board">
      <Branch side="up" edges={upstream} {...peers}/>
      <h3>{isFunction ? '当前函数' : '当前模块'}</h3>
      <article className={'gf-center-card' + (isFunction ? ' gf-function' : '')} aria-label={isFunction ? '当前聚焦函数' : '当前聚焦模块'}>
        <div className="gf-center-kicker">{shortDir(file) || community?.label || focus.community}</div>
        <h2>{focus.label}</h2>
        <button type="button" className="gf-file-path" title={'复制路径 · ' + location}
          onClick={() => onCopy(file, '已复制路径')}>
          <code>{location}</code><Copy size={12}/>
        </button>
        <div className="gf-center-actions">
          <button type="button" onClick={() => onSetPathSource(focus.id)}><Route size={13}/>设为起点</button>
          <button type="button" aria-expanded={details} onClick={() => setDetails(!details)}>
            {details ? '收起详情' : '查看详情'}<ChevronDown size={13}/>
          </button>
        </div>
      </article>
      <Branch side="down" edges={downstream} {...peers}/>
      <div className="gf-wire-key">
        <span>{path.length ? '追踪路径' : '重点关系'}</span><span>其他关系</span>
        {!extractedOnly && [...upstream, ...downstream].some(e => e.confidence !== 'EXTRACTED') && <span>非确证</span>}
      </div>
    </div>
    {details && <section className="gf-module-info">
      <header><strong>{community?.label ?? focus.community}</strong> 入 {focus.in_degree} · 出 {focus.out_degree}</header>
      <code>{location}</code>
      {focus.note && <p>{focus.note}</p>}
      <div className="gf-insp-links">
        <button type="button" onClick={() => onTraceToNode(focus.id)}><Route size={13}/>追踪到此{isFunction ? '函数' : '模块'}</button>
        <button type="button" onClick={() => onVisit('sdd', focus.task || taskId)}>SDD 开发<ArrowUpRight size={13}/></button>
        <button type="button" onClick={() => onVisit('review', focus.task || taskId)}>Review<ArrowUpRight size={13}/></button>
        <button type="button" onClick={() => onVisit('dt', focus.task || taskId)}>DT 门禁<ArrowUpRight size={13}/></button>
      </div>
    </section>}
    {fileFunctions.length > 0 && <section className="gf-module-info">
      <header><strong>文件内函数</strong>{fileFunctions.length} 个 · 点击查看调用关系</header>
      <div className="gf-symbols">
        {fileFunctions.map(fn => <button key={fn.id} type="button" onClick={() => onFocusFunction(fn.id)}>
          <code>{fn.label}</code>
        </button>)}
      </div>
    </section>}
    {symbols.length > 0 && <section className="gf-module-info">
      <header><strong>关键符号</strong>{focus.label}
        {focus.symbol_count && focus.symbol_count > symbols.length ? ' · 收录 ' + symbols.length + ' / ' + focus.symbol_count : ''}
        {symbols.length > 8 && <button type="button" aria-expanded={allSymbols} onClick={() => setAllSymbols(!allSymbols)}>
          {allSymbols ? '收起' : '展开全部 ' + symbols.length + ' 个'}<ChevronDown size={13}/>
        </button>}
      </header>
      <div className="gf-symbols">
        {symbols.slice(0, allSymbols ? undefined : 8).map(sym => <code key={sym}>{sym}()</code>)}
      </div>
    </section>}
  </div>
}
