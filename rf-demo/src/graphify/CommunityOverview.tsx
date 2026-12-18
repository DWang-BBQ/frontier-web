import { ArrowRight, ArrowUpRight, ChevronRight } from 'lucide-react'
import { byCallPriority, COMMUNITY_COLORS, moduleChains, type GraphData, type GraphNode } from './model'

interface Props {
  graph: GraphData
  functions: GraphData
  onFocusFunction: (id: string) => void
  onFocusNode: (id: string) => void
  onOpenCommunityMap: (communityId: string) => void
}

function grouped(nodes: GraphNode[]) {
  const groups = new Map<string, GraphNode[]>()
  for (const node of nodes) {
    if (!groups.has(node.community)) groups.set(node.community, [])
    groups.get(node.community)!.push(node)
  }
  return groups
}

export function CommunityOverview({ graph, functions, onFocusFunction, onFocusNode, onOpenCommunityMap }: Props) {
  const files = grouped(graph.nodes)
  const members = grouped(functions.nodes)
  const chains = moduleChains(functions)
  const edgeMap = new Map(functions.edges.map(e => [JSON.stringify([e.source, e.target]), e]))
  const groups = new Map(graph.communities.map(c => [c.id, c]))
  // Some groups no longer have a file on the capped overview canvas.
  const ids = new Set([...groups.keys(), ...members.keys()])
  function fileRow(n: GraphNode) {
    return <button key={n.id} type="button" onClick={() => onFocusNode(n.id)} title={n.source_file}>
      <span>{n.label}</span><small>入 {n.in_degree} · 出 {n.out_degree}</small><ChevronRight size={13}/>
    </button>
  }
  function functionRow(n: GraphNode) {
    return <button key={n.id} type="button" onClick={() => onFocusFunction(n.id)} title={n.source_file}>
      <span>{n.label}</span><small>{n.source_file.split('/').pop()}</small><ChevronRight size={13}/>
    </button>
  }

  return <div className="gf-wall">
    {[...ids].map((id, idx) => {
      const c = groups.get(id)
      const groupFiles = (files.get(id) ?? []).sort(byCallPriority)
      const fns = members.get(id) ?? []
      const chain = chains.get(id) ?? []
      const primary = chain.length ? chain : fns.filter(n => !n.shared).slice(0, 5)
      const remaining = fns.filter(n => !primary.includes(n) && !n.shared)
      const shared = fns.filter(n => n.shared)
      const commonFiles = groupFiles.filter(n => n.shared)
      const regular = groupFiles.filter(n => !n.shared)
      const title = c?.label ?? graph.call_graph?.community_labels?.[id] ?? id
      return <article key={id} className="gf-wall-card">
        <header className="gf-wall-head">
          <span className="gf-wall-title">
            <i style={{ background: COMMUNITY_COLORS[idx % COMMUNITY_COLORS.length] }}/>
            <h3 title={title}>{title}</h3>
          </span>
          <span className="gf-wall-meta">{fns.length} 函数{c && ' · 内聚 ' + Math.round(c.cohesion * 100) + '%'}</span>
        </header>

        {primary.length > 0 && <div className="gf-fn-chain">
          <h4>{chain.length ? '核心调用链' : '组内函数'}</h4>
          {primary.map((n, i) => {
            const edge = i && chain.length ? edgeMap.get(JSON.stringify([primary[i - 1].id, n.id])) : null
            return <div key={n.id}>
              {edge && <small className="gf-fn-arrow">↓ {edge.confidence === 'EXTRACTED' ? '' : edge.confidence === 'INFERRED' ? '推断' : '待确认'}</small>}
              <button type="button" title={n.source_file} onClick={() => onFocusFunction(n.id)}>
                <code>{n.label}</code><small>{n.source_file.split('/').pop()}</small>
              </button>
            </div>
          })}
        </div>}
        {!fns.length && <div className="gf-wall-files">{regular.slice(0, 6).map(fileRow)}</div>}
        {remaining.length > 0 && <details><summary>其他函数 · {remaining.length}</summary>
          <div className="gf-wall-files">{remaining.map(functionRow)}</div></details>}
        {regular.length > (fns.length ? 0 : 6) && <details><summary>{fns.length ? '文件依赖' : '全部文件'} · {regular.length}</summary>
          <div className="gf-wall-files">{regular.map(fileRow)}</div></details>}
        {!!(commonFiles.length || shared.length) && <details><summary>公共依赖 · {commonFiles.length} 文件 · {shared.length} 函数</summary>
          <div className="gf-wall-files">{shared.map(functionRow)}</div>
          <div className="gf-wall-files">{commonFiles.map(fileRow)}</div></details>}

        {c && <footer className="gf-wall-foot">
          {c.depends_on?.length ? <div className="gf-wall-deps">
            <span>依赖</span>
            {c.depends_on.map(dep => <button key={dep.id} type="button" onClick={() => onOpenCommunityMap(dep.id)}>
              <ArrowRight size={11}/>{dep.label} <b>{dep.count}</b>
            </button>)}
          </div> : <span className="gf-wall-leaf">无对外依赖</span>}
          <button type="button" className="gf-wall-open" onClick={() => onOpenCommunityMap(id)}>
            子图<ArrowUpRight size={13}/>
          </button>
        </footer>}
      </article>
    })}
    {!ids.size && <p className="gf-empty-note">当前图谱暂无社区数据。</p>}
  </div>
}
