import { useEffect, useRef, useState } from 'react'
import { ArrowDownUp, Bell, CalendarDays, ChevronDown, Columns3, Download, Filter, List, MessageCirclePlus, Plus, RefreshCw, Search, X } from 'lucide-react'
import type { TaskType } from './data'
import { compare, day, finished, group, groupsFor, latest, overdue, shortDate, stage, views, type Change, type Mode, type Sort, type Tracked, type View } from './tracking'
import { MarkButton, Priority, Roadmap, Status, WorkMark } from './WorkControls'
import { DtsTicketRow } from './dts/DtsTicketRow'
import './work.css'

export interface WorkActions {
  change: Change
  open: (id:string, mode?:Mode)=>void
}
interface DtsSyncStatus {
  online: boolean
  loading: boolean
  error: string
  onRefresh: () => void
}
interface Props extends WorkActions {
  type:TaskType
  tasks:Tracked[]
  summary:(tasks:Tracked[])=>void
  create:()=>void
  copy?:(text:string, message?:string)=>void
  onOpenTransition?:(dtsNo:string)=>void
  dtsStatus?:DtsSyncStatus
}

function WorkRow({task:t,change,open,board,today}:{task:Tracked;board:boolean;today:string} & WorkActions) {
  const p=t.personal
  const expanded=!board && t.type==='REQ' && !!p.pin && !finished(t)
  const reminder=!finished(t) && p.remind
  const date=reminder||(!finished(t) && p.due)
  const hint=p.wait&&!finished(t)?'等待 · '+p.wait:latest(t)
  return <article className={'work-row'+(expanded?' featured':'')} data-unread={!!p.unread}>
    <Priority task={t} change={change}/>
    <button className="work-subject" onClick={()=>open(t.id)}>
      <code>{t.id}</code>
      <span className="work-name"><strong>{t.title}</strong>
        <small>{hint}</small>
      </span>
      <span className="work-meta">{t.type==='REQ'?p.version:p.severity}</span>
      <Status task={t}/>
      <span className="work-date" data-overdue={overdue(t,today)} title={date?(reminder?'提醒 ':'截止 ')+date:undefined}>
        {reminder?<Bell size={14}/>:date?<CalendarDays size={14}/>:null}
        {date?shortDate(date):'—'}
      </span>
    </button>
    <div className="work-row-actions">
      <button className="work-icon" title="快速更新" aria-label={'快速更新 '+t.id}
        onClick={()=>open(t.id,t.type==='REQ'?'progress':'sync')}><MessageCirclePlus size={16}/></button>
      <MarkButton kind="watch" task={t} change={change}/>
      <MarkButton kind="pin" task={t} change={change}/>
    </div>
    {expanded && <Roadmap task={t} change={change}/>}
  </article>
}

const sortNames={priority:'优先级', due:'截止日期', recent:'最近更新'}

export function TasksModule({type,tasks,change,open,summary,create,copy,onOpenTransition,dtsStatus}:Props) {
  const plan=type==='REQ'
  const [view,setView]=useState<View>('mine')
  const [board,setBoard]=useState(false)
  const [sort,setSort]=useState<Sort>('priority')
  const [filter,setFilter]=useState('')
  const [searching,search]=useState(false)
  const [query,setQuery]=useState('')
  const [folded,fold]=useState<string[]>([])
  const root=useRef<HTMLDivElement>(null)
  const [today,setToday]=useState(day)
  useEffect(()=>{
    const timer=setInterval(()=>setToday(day()),60000)
    return ()=>clearInterval(timer)
  },[])
  const tabs:Record<View,string>={mine:plan?'我的 PR':'我的待办',watch:'我关注的',closed:plan?'已交付':'已闭环',all:'全部'}
  const filters:Record<string,(t:Tracked)=>boolean>={
    '已置顶':t=>!!t.personal.pin,'高优先级':t=>(t.personal.priority??0)>=3,
    '已逾期':t=>overdue(t,today),'今日到期':t=>!finished(t)&&t.personal.due===today,
    '等待他人':t=>!finished(t)&&!!t.personal.wait,'有提醒':t=>!finished(t)&&!!t.personal.remind,
  }
  if (!plan) filters['未读']=t=>!!t.personal.unread
  for (const t of tasks) {
    filters[t.domain]=x=>x.domain===t.domain
    const version=t.personal.version
    if (version) filters[version]=x=>x.personal.version===version
    filters[stage(t)]=x=>stage(x)===stage(t)
  }
  const q=query.trim().toLowerCase()
  const matches=tasks.filter(t=>views[view](t) && (!filters[filter]||filters[filter](t)) &&
    [t.id,t.title,t.assignee,t.domain,t.spec,latest(t),t.personal.next,t.personal.version].join(' ').toLowerCase().includes(q))
    .sort((a,b)=>compare(a,b,sort))
  const groups=groupsFor(type,board).map(label=>({label,items:matches.filter(t=>(board?stage(t):group(t,today))===label)}))
  function reset(){setFilter('');setQuery('');search(false);fold([])}
  useEffect(()=>{
    function navigate(e:KeyboardEvent){
      const el=root.current
      if(!el || el.closest('[inert]') || e.ctrlKey || e.altKey || e.metaKey || e.isComposing ||
        (e.target as HTMLElement).matches('input,select,textarea,[contenteditable]'))return
      if(e.key==='/'){e.preventDefault();search(true);el.querySelector<HTMLInputElement>('.work-search input')?.focus()}
      if(e.key!=='j' && e.key!=='k')return
      const rows=Array.from(el.querySelectorAll<HTMLButtonElement>('.work-subject,.dts-title-btn'))
      const index=rows.findIndex(row=>row===document.activeElement)
      const next=rows[index<0?0:index+(e.key==='j'?1:-1)]
      if(next){e.preventDefault();next.focus();next.scrollIntoView({block:'nearest'})}
    }
    window.addEventListener('keydown',navigate)
    return ()=>window.removeEventListener('keydown',navigate)
  },[])
  return <div className="work" ref={root}>
    <header className="work-heading">
      <div><h1>{plan?'Version Plan':'DTS'}<span>.</span></h1><WorkMark plan={plan}/></div>
      <div className="work-heading-actions">
        {!plan && dtsStatus ? <>
          <small title={dtsStatus.online ? '已连接本地 DTS MCP 服务' : dtsStatus.error || '当前显示本地示例数据'}>
            {dtsStatus.online ? 'DTS 已同步' : dtsStatus.loading ? '正在同步 DTS…' : '离线示例'}
          </small>
          <button className="work-icon" aria-label="刷新 DTS 问题单" title={dtsStatus.error || '刷新 DTS 问题单'}
            disabled={dtsStatus.loading} onClick={dtsStatus.onRefresh}><RefreshCw size={15}/></button>
        </> : <small>本地示例</small>}
        <button className="work-icon" aria-label="导出当前列表" title="导出当前列表" disabled={!matches.length}
          onClick={()=>summary(groups.flatMap(g=>g.items))}><Download size={16}/></button>
        <button className="work-primary" onClick={create}><Plus size={17}/>{plan?'新建 PR':'新建 DTS'}</button>
      </div>
    </header>
    <div className="work-bar">
      <div className="work-tabs" role="group" aria-label="个人视图">
        {(Object.keys(tabs) as View[]).map(k=><button key={k} aria-pressed={view===k} onClick={()=>{setView(k);reset()}}>
          {tabs[k]}<small>{tasks.filter(views[k]).length}</small></button>)}
      </div>
      <div className="work-tools">
        {searching?<div className="work-search"><Search size={15}/>
          <input autoFocus value={query} aria-label="搜索当前列表" placeholder="搜索编号、标题、进展" onChange={e=>{setQuery(e.target.value);fold([])}}
            onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setQuery('');search(false)}}}/>
          <button aria-label="关闭搜索" onClick={()=>{setQuery('');search(false)}}><X size={14}/></button></div>
          :<button className="work-icon" aria-label="搜索当前列表" title="搜索当前列表  /" onClick={()=>search(true)}><Search size={17}/></button>}
        <label className="work-tool" data-set={!!filter} title={filter||'筛选'}><Filter size={15}/>{filter||'筛选'}
          <select aria-label="筛选" value={filter} onChange={e=>{setFilter(e.target.value);fold([])}}>
            <option value="">不限条件</option>
            {Object.keys(filters).map(k=><option key={k}>{k}</option>)}
          </select>
        </label>
        <label className="work-tool" title="排序"><ArrowDownUp size={15}/>{sortNames[sort]}
          <select aria-label="排序" value={sort} onChange={e=>setSort(e.target.value as Sort)}>
            {Object.entries(sortNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <div className="work-layout">
          <button className="work-icon" title="列表" aria-label="列表" aria-pressed={!board} onClick={()=>{setBoard(false);fold([])}}><List size={16}/></button>
          <button className="work-icon" title="看板" aria-label="看板" aria-pressed={board} onClick={()=>{setBoard(true);fold([])}}><Columns3 size={15}/></button>
        </div>
      </div>
    </div>
    {matches.length?<div className={board?'work-board':'work-list'}>
      {groups.map(({label,items})=>{
        const collapsed=folded.includes(label)
        return items.length>0 && <section key={label}>
          <h2><button aria-expanded={!collapsed} onClick={()=>fold(collapsed?folded.filter(f=>f!==label):[...folded,label])}>
            <ChevronDown size={15}/>{label}<small>{items.length}</small></button></h2>
          {!collapsed && items.map(t =>
            t.source === 'dts'
              ? <DtsTicketRow key={t.id} task={t} change={change} open={open} copy={copy} onOpenTransition={onOpenTransition}/>
              : <WorkRow key={t.id} task={t} change={change} open={open} board={board} today={today}/>
          )}
        </section>
      })}
    </div>:<div className="work-empty"><p>{q||filter?'没有匹配的事项':view==='watch'?'点击星标，关注需要跟进的事项。':'当前视图暂无事项'}</p>
      <button onClick={()=>{reset();setView('all')}}>查看全部</button></div>}
  </div>
}
