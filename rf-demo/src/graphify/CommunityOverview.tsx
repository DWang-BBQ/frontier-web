import { ArrowRight, ArrowUpRight, ChevronRight } from 'lucide-react'
import { COMMUNITY_COLORS, type GraphData } from './model'

interface Props {
  graph: GraphData
  selectedId: string
  onFocusNode: (id: string) => void
  onOpenCommunityMap: (communityId: string) => void
}

export function CommunityOverview({ graph, selectedId, onFocusNode, onOpenCommunityMap }: Props) {
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]))
  return <div className="gf-wall">
    {graph.communities.map((c, idx) => {
      const color = COMMUNITY_COLORS[idx % COMMUNITY_COLORS.length]
      const members = graph.nodes
        .filter(n => n.community === c.id)
        .sort((a, b) => b.degree - a.degree || a.label.localeCompare(b.label))
      const topFiles = members.slice(0, 6)
      return <article key={c.id} className="gf-wall-card">
        <header className="gf-wall-head">
          <span className="gf-wall-title">
            <i style={{ background: color }}/>
            <h3>{c.label}</h3>
          </span>
          <span className="gf-wall-meta">{c.count} 模块 · 内聚 {Math.round(c.cohesion * 100)}%</span>
        </header>

        <div className="gf-wall-files">
          {topFiles.map(n => <button key={n.id} type="button"
            className={n.id === selectedId ? 'active' : undefined}
            onClick={() => onFocusNode(n.id)}>
            <span>{n.label}</span>
            <small>入 {n.in_degree} · 出 {n.out_degree}</small>
            <ChevronRight size={13}/>
          </button>)}
          {members.length > topFiles.length && <p className="gf-wall-more">另有 {members.length - topFiles.length} 个模块</p>}
        </div>

        <footer className="gf-wall-foot">
          {c.depends_on && c.depends_on.length > 0 ? <div className="gf-wall-deps">
            <span>依赖</span>
            {c.depends_on.map(dep => <button key={dep.id} type="button" onClick={() => onOpenCommunityMap(dep.id)}>
              <ArrowRight size={11}/>{dep.label} <b>{dep.count}</b>
            </button>)}
          </div> : <span className="gf-wall-leaf">独立子模块（无对外依赖）</span>}

          <button type="button" className="gf-wall-open" onClick={() => onOpenCommunityMap(c.id)}>
            子图<ArrowUpRight size={13}/>
          </button>
        </footer>
      </article>
    })}
    {!graph.communities.length && nodeMap.size === 0 && <p className="gf-empty-note">当前图谱暂无社区数据。</p>}
  </div>
}
