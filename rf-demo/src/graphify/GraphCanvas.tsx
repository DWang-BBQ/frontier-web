import { useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import { COMMUNITY_COLORS, type GraphData, type GraphEdge, type GraphNode } from './model'

interface Props {
  graph: GraphData
  selectedId: string
  communityFilter: string
  extractedOnly: boolean
  searchTerm: string
  highlightNodes: Set<string>
  highlightEdges: Set<string>
  onSelect: (id: string) => void
}

function edgeKey(e: Pick<GraphEdge, 'source' | 'target' | 'relation'>) {
  return `${e.source}→${e.target}·${e.relation}`
}

function edgePath(a: GraphNode, b: GraphNode, hasReverse: boolean) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const dist = Math.hypot(dx, dy) || 1
  const padStart = Math.min(18, 9 + a.degree * 0.7)
  const padEnd = Math.min(20, 11 + b.degree * 0.7)
  const sx = a.x + (dx / dist) * padStart
  const sy = a.y + (dy / dist) * padStart
  const tx = b.x - (dx / dist) * padEnd
  const ty = b.y - (dy / dist) * padEnd
  const curve = hasReverse ? 28 : Math.min(20, dist * 0.065)
  const mx = (sx + tx) / 2 - (dy / dist) * curve
  const my = (sy + ty) / 2 + (dx / dist) * curve
  return `M${sx.toFixed(1)} ${sy.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`
}

export function GraphCanvas({
  graph, selectedId, communityFilter, extractedOnly, searchTerm,
  highlightNodes, highlightEdges, onSelect,
}: Props) {
  const markerId = useId()
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 })
  const [showAllEdges, setShowAllEdges] = useState(false)
  const drag = useRef<{ active: boolean; x: number; y: number; vx: number; vy: number }>({
    active: false, x: 0, y: 0, vx: 0, vy: 0,
  })

  const commColors = useMemo(
    () => new Map(graph.communities.map((c, idx) => [c.id, COMMUNITY_COLORS[idx % COMMUNITY_COLORS.length]])),
    [graph.communities],
  )
  const nodeMap = useMemo(() => new Map(graph.nodes.map(n => [n.id, n])), [graph.nodes])
  const term = searchTerm.trim().toLowerCase()
  const hasQueryFocus = highlightNodes.size > 0
  const dense = graph.nodes.length > 26 && !communityFilter

  // Community cluster centroids for quiet background titles
  const clusterHeads = useMemo(() => {
    const groups = new Map<string, { label: string; color: string; sumX: number; minY: number; count: number }>()
    for (const n of graph.nodes) {
      if (communityFilter && n.community !== communityFilter) continue
      const c = graph.communities.find(item => item.id === n.community)
      if (!c) continue
      const prev = groups.get(c.id)
      if (!prev) {
        groups.set(c.id, {
          label: c.label, color: commColors.get(c.id) ?? '#191a18',
          sumX: n.x, minY: n.y, count: 1,
        })
      } else {
        prev.sumX += n.x
        prev.minY = Math.min(prev.minY, n.y)
        prev.count += 1
      }
    }
    return [...groups.entries()].map(([id, g]) => ({
      id, label: g.label, color: g.color, x: g.sumX / g.count, y: Math.max(24, g.minY - 24), count: g.count,
    }))
  }, [graph.nodes, graph.communities, commColors, communityFilter])

  const allVisibleEdges = graph.edges.filter(e => !extractedOnly || e.confidence === 'EXTRACTED')
  const pairSet = new Set(allVisibleEdges.map(e => `${e.source}|${e.target}`))

  // Keep canvas readable: on dense graphs render only focal/path/community edges unless user toggles "all edges".
  const renderedEdges = allVisibleEdges.filter(e => {
    const key = edgeKey(e)
    const isPath = highlightEdges.has(key) || highlightEdges.has(`${e.source}→${e.target}`)
    if (isPath) return true
    if (showAllEdges) return true
    if (communityFilter) {
      const s = nodeMap.get(e.source)
      const t = nodeMap.get(e.target)
      return s?.community === communityFilter && t?.community === communityFilter
    }
    if (!dense) return true
    return e.source === selectedId || e.target === selectedId
  })

  const directNeighbors = new Set<string>()
  const topNeighborLabels = new Set<string>()
  if (selectedId) {
    directNeighbors.add(selectedId)
    const scored: Array<{ id: string; w: number }> = []
    for (const e of allVisibleEdges) {
      if (e.source === selectedId) { directNeighbors.add(e.target); scored.push({ id: e.target, w: e.weight }) }
      if (e.target === selectedId) { directNeighbors.add(e.source); scored.push({ id: e.source, w: e.weight }) }
    }
    scored.sort((a, b) => b.w - a.w)
    for (const item of scored.slice(0, 10)) topNeighborLabels.add(item.id)
  }

  const topGodSet = new Set(graph.god_nodes.slice(0, 6).map(g => g.id))

  const matchedSearch = new Set<string>()
  if (term) {
    for (const n of graph.nodes) {
      if (
        n.label.toLowerCase().includes(term) ||
        n.source_file.toLowerCase().includes(term) ||
        n.symbols.some(s => s.toLowerCase().includes(term))
      ) {
        matchedSearch.add(n.id)
      }
    }
  }

  function isNodeDimmed(n: GraphNode) {
    if (communityFilter && n.community !== communityFilter) return true
    if (term && !matchedSearch.has(n.id)) return true
    if (hasQueryFocus && !highlightNodes.has(n.id)) return true
    if (!hasQueryFocus && !term && !communityFilter && selectedId && !directNeighbors.has(n.id)) return true
    return false
  }

  function shouldShowLabel(n: GraphNode, dim: boolean) {
    if (n.id === selectedId || highlightNodes.has(n.id) || matchedSearch.has(n.id)) return true
    if (communityFilter && n.community === communityFilter) return true
    if (view.scale >= 1.35 && !dim) return true
    if (!dense) return true
    if (topNeighborLabels.has(n.id)) return true
    return !selectedId && topGodSet.has(n.id)
  }

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    if ((e.target as Element).closest('[data-node]')) return
    drag.current = { active: true, x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    if (!drag.current.active) return
    const dx = (e.clientX - drag.current.x) / view.scale
    const dy = (e.clientY - drag.current.y) / view.scale
    setView(prev => ({ ...prev, x: drag.current.vx + dx, y: drag.current.vy + dy }))
  }

  function onPointerUp(e: PointerEvent<SVGSVGElement>) {
    if (!drag.current.active) return
    drag.current.active = false
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const zoom = (factor: number) =>
    setView(prev => ({ ...prev, scale: Math.max(0.55, Math.min(2.6, +(prev.scale * factor).toFixed(2))) }))

  const maxCoordX = Math.max(1000, ...graph.nodes.map(n => n.x + 80))
  const maxCoordY = Math.max(620, ...graph.nodes.map(n => n.y + 60))
  const vbW = maxCoordX > 1080 ? 1280 : 1000
  const vbH = maxCoordY > 680 ? 820 : 620

  return <div className="gf-stage">
    <div className="gf-stage-bar">
      <span className="gf-legend">
        <span><i className="solid"/>源码确证</span>
        <span><i className="dashed"/>语义推断</span>
        <span><i className="dotted"/>待确认</span>
      </span>
      <div className="gf-stage-right">
        {dense && <label className="gf-check">
          <input type="checkbox" checked={showAllEdges} onChange={e => setShowAllEdges(e.target.checked)}/>
          显示全部 {allVisibleEdges.length} 条连线
        </label>}
        <div className="gf-zoom" role="group" aria-label="画布缩放">
          <button type="button" aria-label="缩小" onClick={() => zoom(0.84)}><Minus size={14}/></button>
          <code>{Math.round(view.scale * 100)}%</code>
          <button type="button" aria-label="放大" onClick={() => zoom(1.18)}><Plus size={14}/></button>
          <button type="button" aria-label="重置视图" onClick={() => setView({ x: 0, y: 0, scale: 1 })}><Maximize2 size={13}/></button>
        </div>
      </div>
    </div>

    <svg className="gf-svg" viewBox={`0 0 ${vbW} ${vbH}`} role="img" aria-label={`${graph.repo} 架构图谱`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      <defs>
        <marker id={markerId + '-m'} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M1 1.5L8.5 5L1 8.5Z" fill="#b7b7ae"/>
        </marker>
        <marker id={markerId + '-hi'} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M1 1.5L8.5 5L1 8.5Z" fill="#c44314"/>
        </marker>
      </defs>

      <g transform={`translate(${vbW / 2 + view.x * view.scale} ${vbH / 2 + view.y * view.scale}) scale(${view.scale}) translate(${-vbW / 2} ${-vbH / 2})`}>
        {clusterHeads.map(ch => <text key={ch.id} x={ch.x} y={ch.y} textAnchor="middle"
          className="gf-cluster-label" fill={ch.color}>
          {ch.label} ({ch.count})
        </text>)}

        {renderedEdges.map(e => {
          const src = nodeMap.get(e.source)
          const dst = nodeMap.get(e.target)
          if (!src || !dst) return null
          const key = edgeKey(e)
          const isPathEdge = highlightEdges.has(key) || highlightEdges.has(`${e.source}→${e.target}`)
          const isSelectedEdge = !hasQueryFocus && (e.source === selectedId || e.target === selectedId)
          const hi = isPathEdge || isSelectedEdge
          const dim = (communityFilter && src.community !== communityFilter && dst.community !== communityFilter) ||
            (hasQueryFocus && !isPathEdge) ||
            (!hasQueryFocus && selectedId && !isSelectedEdge)
          const hasReverse = pairSet.has(`${e.target}|${e.source}`)
          return <path key={key} d={edgePath(src, dst, hasReverse)}
            className={'gf-edge' + (hi ? ' hi' : dim ? ' dim' : '')}
            data-conf={e.confidence}
            markerEnd={`url(#${markerId}-${hi ? 'hi' : 'm'})`}/>
        })}

        {graph.nodes.map(n => {
          const selected = n.id === selectedId
          const inPath = highlightNodes.has(n.id)
          const dim = isNodeDimmed(n)
          const color = commColors.get(n.community) ?? '#191a18'
          const r = Math.min(13, 5 + Math.sqrt(n.degree + 1) * 1.65)
          const isDoc = n.file_type === 'document'
          const showLabel = shouldShowLabel(n, dim)
          return <g key={n.id} data-node={n.id} className={'gf-node' + (selected ? ' selected' : '') + (inPath ? ' in-path' : '') + (dim ? ' dim' : '')}
            transform={`translate(${n.x} ${n.y})`}
            role="button" tabIndex={0} aria-label={`${n.label}（${n.source_file || n.id}）`}
            onClick={() => onSelect(n.id)}
            onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect(n.id) } }}>
            {(selected || inPath) && <circle r={r + 5.5} fill="none" stroke={selected ? '#c44314' : color} strokeWidth="1.35" opacity=".48"/>}
            {isDoc
              ? <rect x={-r} y={-r} width={r * 2} height={r * 2} rx="3" fill={selected ? '#c44314' : '#faf9f5'} stroke={selected ? '#c44314' : color} strokeWidth="1.8"/>
              : <circle r={r} fill={selected ? '#191a18' : inPath ? '#c44314' : '#faf9f5'} stroke={selected ? '#191a18' : color} strokeWidth={selected ? 2.4 : 2}/>}
            {!selected && !isDoc && !inPath && <circle r={Math.max(2.2, r * 0.34)} fill={color}/>}
            {showLabel && <text y={r + 14} textAnchor="middle">{n.label}</text>}
          </g>
        })}
      </g>
    </svg>
  </div>
}
