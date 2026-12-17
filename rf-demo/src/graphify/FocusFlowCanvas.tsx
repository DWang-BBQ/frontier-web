import { useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, Copy, FileCode2, Route } from 'lucide-react'
import {
  COMMUNITY_COLORS, CONFIDENCE_LABELS, RELATION_LABELS,
  type GraphData, type GraphEdge, type GraphNode, type GraphQueryResult,
} from './model'

interface Props {
  graph: GraphData
  focus: GraphNode
  upstream: GraphEdge[]
  downstream: GraphEdge[]
  extractedOnly: boolean
  trail: string[]
  pathResult: GraphQueryResult | null
  onSelect: (id: string) => void
  onCopy: (v: string, msg?: string) => void
  onSetPathSource: (id: string) => void
  onTraceToNode: (id: string) => void
  onVisit: (page: 'sdd' | 'review' | 'dt', taskId: string) => void
  taskId: string
}

const MAX_PER_SIDE = 10

function shortDir(path: string) {
  const idx = path.lastIndexOf('/')
  return idx > 0 ? path.slice(0, idx) : ''
}

function ConnectorColumn({ edges, side }: { edges: GraphEdge[]; side: 'left' | 'right' }) {
  if (!edges.length) return <div className="gf-flow-gutter" aria-hidden="true"/>
  const count = edges.length
  const h = Math.max(220, count * 66)
  const midY = h / 2
  return <svg className="gf-flow-gutter" viewBox={`0 0 64 ${h}`} preserveAspectRatio="none" aria-hidden="true">
    {edges.map((e, i) => {
      const y = ((i + 0.5) / count) * h
      const d = side === 'left'
        ? `M0 ${y.toFixed(1)} C30 ${y.toFixed(1)} 34 ${midY.toFixed(1)} 64 ${midY.toFixed(1)}`
        : `M0 ${midY.toFixed(1)} C30 ${midY.toFixed(1)} 34 ${y.toFixed(1)} 64 ${y.toFixed(1)}`
      return <path key={e.source + e.target + e.relation} d={d}
        className="gf-flow-wire" data-conf={e.confidence}/>
    })}
  </svg>
}

export function FocusFlowCanvas({
  graph, focus, upstream, downstream, extractedOnly, trail, pathResult,
  onSelect, onCopy, onSetPathSource, onTraceToNode, onVisit, taskId,
}: Props) {
  const [showAllUp, setShowAllUp] = useState(false)
  const [showAllDown, setShowAllDown] = useState(false)
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]))
  const commMap = new Map(graph.communities.map((c, idx) => [c.id, {
    ...c, color: COMMUNITY_COLORS[idx % COMMUNITY_COLORS.length],
  }]))

  const upList = upstream.filter(e => !extractedOnly || e.confidence === 'EXTRACTED')
  const downList = downstream.filter(e => !extractedOnly || e.confidence === 'EXTRACTED')
  const visibleUp = showAllUp ? upList : upList.slice(0, MAX_PER_SIDE)
  const visibleDown = showAllDown ? downList : downList.slice(0, MAX_PER_SIDE)
  const focusComm = commMap.get(focus.community)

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
        <strong>最短调用路径</strong>
        <span>{pathResult.edges.length} 跳 · {pathResult.directed ? '有向依赖链' : '无向关联路径'}</span>
      </div>
      <div className="gf-chain-nodes">
        {pathResult.node_ids.map((nid, idx) => {
          const node = nodeMap.get(nid)
          const edge = pathResult.edges[idx]
          if (!node) return null
          return <span key={nid + idx} className="gf-chain-hop">
            <button type="button" className={nid === focus.id ? 'active' : undefined} onClick={() => onSelect(nid)}>
              <strong>{node.label}</strong>
              {shortDir(node.source_file) && <small>{shortDir(node.source_file)}</small>}
            </button>
            {edge && <span className="gf-chain-arrow">
              <small>{RELATION_LABELS[edge.relation] || edge.relation}</small>
              <ArrowRight size={13}/>
            </span>}
          </span>
        })}
      </div>
    </div>}

    <div className="gf-flow-board">
      {/* Left column: Upstream callers */}
      <div className="gf-flow-col">
        <div className="gf-col-head">
          <h3>上游调用方</h3>
          <small>影响面 · {upList.length}</small>
        </div>
        {!upList.length ? <p className="gf-col-empty">无直接上游调用方（顶层入口）</p> : <>
          <div className="gf-card-stack">
            {visibleUp.map(e => {
              const peer = nodeMap.get(e.source)
              if (!peer) return null
              const c = commMap.get(peer.community)
              return <button key={e.source + e.relation} type="button" className="gf-peer-card" onClick={() => onSelect(peer.id)}>
                <div className="gf-peer-top">
                  <i style={{ background: c?.color ?? '#191a18' }}/>
                  <strong>{peer.label}</strong>
                  <span className="gf-rel-tag" data-conf={e.confidence}>
                    {RELATION_LABELS[e.relation] || e.relation}{e.weight > 1 ? ` ×${e.weight}` : ''}
                  </span>
                </div>
                <div className="gf-peer-sub">
                  <code>{shortDir(peer.source_file) || c?.label || ''}</code>
                  <small>{CONFIDENCE_LABELS[e.confidence]}</small>
                </div>
              </button>
            })}
          </div>
          {upList.length > MAX_PER_SIDE && <button type="button" className="gf-more-btn" onClick={() => setShowAllUp(!showAllUp)}>
            {showAllUp ? '收起上游列表' : `展开其余 ${upList.length - MAX_PER_SIDE} 个调用方`}<ChevronDown size={13}/>
          </button>}
        </>}
      </div>

      <ConnectorColumn edges={visibleUp} side="left"/>

      {/* Center column: Current focused module */}
      <article className="gf-center-card" aria-label="当前聚焦模块">
        <div className="gf-center-kicker">
          <span className="gf-insp-comm">
            <i style={{ background: focusComm?.color ?? '#191a18' }}/>
            {focusComm?.label ?? focus.community}
          </span>
          <span className="gf-insp-deg">入 {focus.in_degree} · 出 {focus.out_degree}</span>
        </div>

        <h2>{focus.label}</h2>
        <button type="button" className="gf-file-path" title="复制文件路径"
          onClick={() => onCopy(focus.source_file || focus.id, '已复制路径')}>
          <FileCode2 size={13}/>
          <code>{focus.source_file || focus.id}{focus.source_location ? ':' + focus.source_location : ''}</code>
          <Copy size={12}/>
        </button>

        {focus.note && <p className="gf-center-note">{focus.note}</p>}

        {focus.symbols.length > 0 && <div className="gf-center-sec">
          <h4>内部关键符号 <small>{focus.symbol_count && focus.symbol_count > focus.symbols.length ? `${focus.symbols.length} / ${focus.symbol_count}` : focus.symbols.length}</small></h4>
          <div className="gf-symbols">
            {focus.symbols.map(sym => <code key={sym}>{sym}()</code>)}
          </div>
        </div>}

        <div className="gf-center-actions">
          <button type="button" className="gf-ghost" onClick={() => onSetPathSource(focus.id)}>
            <Route size={13}/>设为路径起点
          </button>
          <button type="button" className="gf-ghost" onClick={() => onTraceToNode(focus.id)}>
            查到此节点
          </button>
        </div>

        <div className="gf-insp-links">
          <button type="button" onClick={() => onVisit('sdd', focus.task || taskId)}>SDD 开发<ArrowUpRight size={13}/></button>
          <button type="button" onClick={() => onVisit('review', focus.task || taskId)}>Review<ArrowUpRight size={13}/></button>
          <button type="button" onClick={() => onVisit('dt', focus.task || taskId)}>DT 门禁<ArrowUpRight size={13}/></button>
        </div>
      </article>

      <ConnectorColumn edges={visibleDown} side="right"/>

      {/* Right column: Downstream dependencies */}
      <div className="gf-flow-col">
        <div className="gf-col-head">
          <h3>下游依赖</h3>
          <small>依赖项 · {downList.length}</small>
        </div>
        {!downList.length ? <p className="gf-col-empty">无直接下游依赖（底层叶子模块）</p> : <>
          <div className="gf-card-stack">
            {visibleDown.map(e => {
              const peer = nodeMap.get(e.target)
              if (!peer) return null
              const c = commMap.get(peer.community)
              return <button key={e.target + e.relation} type="button" className="gf-peer-card" onClick={() => onSelect(peer.id)}>
                <div className="gf-peer-top">
                  <i style={{ background: c?.color ?? '#191a18' }}/>
                  <strong>{peer.label}</strong>
                  <span className="gf-rel-tag" data-conf={e.confidence}>
                    {RELATION_LABELS[e.relation] || e.relation}{e.weight > 1 ? ` ×${e.weight}` : ''}
                  </span>
                </div>
                <div className="gf-peer-sub">
                  <code>{shortDir(peer.source_file) || c?.label || ''}</code>
                  <small>{CONFIDENCE_LABELS[e.confidence]}</small>
                </div>
              </button>
            })}
          </div>
          {downList.length > MAX_PER_SIDE && <button type="button" className="gf-more-btn" onClick={() => setShowAllDown(!showAllDown)}>
            {showAllDown ? '收起依赖列表' : `展开其余 ${downList.length - MAX_PER_SIDE} 个依赖项`}<ChevronDown size={13}/>
          </button>}
        </>}
      </div>
    </div>
  </div>
}
