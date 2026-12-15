import { Activity, ChevronRight, Columns3, Download, FileText, LayoutList, Plus, TriangleAlert } from 'lucide-react'
import { ALL_STATUSES, type WorkbenchTask } from './data'
import { useState } from 'react'

interface Props {
  tasks: WorkbenchTask[]
  viewMode: 'list' | 'board'
  setViewMode: (mode: 'list' | 'board') => void
  filter: string
  setFilter: (filter: string) => void
  onOpenTask: (taskId: string) => void
  onOpenNewModal: () => void
  summary: () => void
}

const filters = ['全部', '需求', '问题', '待验证', '已闭环']
function matches(t: WorkbenchTask, label: string) {
  return label === '全部' || label === t.status || label === (t.type === 'REQ' ? '需求' : '问题')
}
export function TasksModule({tasks, viewMode, setViewMode, filter, setFilter, onOpenTask, onOpenNewModal, summary}: Props) {
  const [domain, setDomain] = useState('')
  const subset = tasks.filter(t => !domain || t.domain === domain)
  const visible = subset.filter(t=>matches(t,filter))
  return <>
    <div className="wb-title">
      <h1>需求与问题</h1>
      <div className="wb-inline">
        <button className="wb-btn" onClick={summary}><Download size={15}/>导出全部汇总</button>
        <button className="wb-btn primary" onClick={onOpenNewModal}><Plus size={16}/>新建工单</button>
      </div>
    </div>
    <div className="wb-row items-toolbar">
      <div className="wb-tabs">
        {filters.map(label=><button key={label} aria-pressed={filter===label} onClick={()=>setFilter(label)}>{label} <span>{subset.filter(t=>matches(t,label)).length}</span></button>)}
      </div>
      <div className="wb-inline">
        <select aria-label="按责任域筛选" value={domain} onChange={e=>setDomain(e.target.value)}>
          <option value="">所有责任域</option>
          {[...new Set(tasks.map(t=>t.domain))].map(d=><option key={d}>{d}</option>)}
        </select>
        <div className="wb-tabs">
          <button onClick={()=>setViewMode('list')} aria-pressed={viewMode==='list'}><LayoutList size={14}/>列表</button>
          <button onClick={()=>setViewMode('board')} aria-pressed={viewMode==='board'}><Columns3 size={14}/>看板</button>
        </div>
      </div>
    </div>
    {viewMode==='list' ? <div className="wb-card run-table">
      <div className="item-grid run-head"><span>编号</span><span>工单标题</span><span>状态</span><span>责任域</span><span>负责人</span><span>最近更新</span><span/></div>
      {visible.map(t=><button key={t.id} className="item-grid run-line" onClick={()=>onOpenTask(t.id)}>
        <span className={'ticket '+t.type}>{t.type==='REQ'?<FileText size={15}/>:<TriangleAlert size={15}/>}{t.id}</span>
        <span className="item-title">{t.title}{t.linkedPaId && <Activity size={15} aria-label="已关联波形"/>}</span>
        <span className={'run-badge '+['','running','waiting','done'][ALL_STATUSES.indexOf(t.status)]}><i/>{t.status}</span>
        <span>{t.domain}</span><span>{t.assignee}</span><span>{t.updatedAt}</span><ChevronRight size={16}/>
      </button>)}
      {!visible.length && <div className="wb-empty">该筛选条件下暂无工单</div>}
    </div> : <div className="item-board">
      {ALL_STATUSES.map(s=>{
        const list = visible.filter(t=>t.status===s)
        return <section key={s}><h3>{s} <small>{list.length}</small></h3>
          {list.map(t=><button key={t.id} className="wb-card" onClick={()=>onOpenTask(t.id)}>
            <div className="wb-row"><span className={'ticket '+t.type}>{t.id}</span>{t.linkedPaId && <Activity size={15}/>}</div>
            <p>{t.title}</p><small>{t.domain} · {t.assignee}</small>
          </button>)}
        </section>
      })}
    </div>}
  </>
}
