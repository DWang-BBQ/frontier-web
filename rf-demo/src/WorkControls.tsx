import { Check, Circle, CircleCheck, CircleDashed, CircleDot, CircleFadingArrowUp, CircleGauge, Pin, Star } from 'lucide-react'
import { finished, phases, priorities, stage, type Change, type Tracked } from './tracking'

export function WorkMark({plan}:{plan:boolean}) {
  return <svg className="work-mark" viewBox="0 0 160 80" fill="none" aria-hidden>
    <g stroke="currentColor" strokeWidth=".7" opacity=".35">
      <path d="M3 58h154M22 54v8m112-8v8M80 4v70" strokeDasharray="2 4"/>
      <path d="M20 28h6m-3-3v6m106 14h6m-3-3v6"/>
    </g>
    {plan ? <>
      <path stroke="currentColor" strokeWidth=".8" d="M14 63 86 20l60 43M86 20v-14"/>
      <path fill="currentColor" d="m30 58 32-26 4 8 20-24-12 29-13-6-4 9-4-4-8 14Zm33 0 23-42 14 24 7-6 22 24Z"/>
      <path fill="var(--folio)" d="m86 16 4 18-4-3-5 8 2-10-6 6z"/>
      <path fill="var(--ember)" d="M86 5 106 9 86 14z"/>
      <path d="M28 69c8-7 53-6 54-13s-14-8 11-13q21-4 24-15" stroke="var(--ember)" strokeWidth="2"/>
      <circle cx="117" cy="28" r="3.3" fill="var(--ember)"/>
    </> : <>
      <g stroke="currentColor"><circle cx="78" cy="40" r="32" strokeWidth=".75"/><circle cx="78" cy="40" r="23" strokeWidth="8"/>
        <circle cx="78" cy="40" r="11" strokeWidth="3.5"/>
        <path d="M11 40h42m48 0h47M77 1v15m0 48v15" strokeWidth=".8"/>
      </g>
      <path fill="var(--folio)" d="m78 40 31-34 17 15z"/>
      <path d="m78 40 49-32" stroke="var(--ember)" strokeWidth="2"/>
      <path fill="currentColor" d="m107 19 14-10 12-1-14 10-14 1zm-1 5 14-10-4 10-15 8z"/>
      <circle cx="78" cy="40" r="5" fill="var(--ember)"/>
    </>}
  </svg>
}

interface ControlProps {task:Tracked; change:Change}

export function Priority({task,change}:ControlProps) {
  const value=task.personal.priority??0
  return <label className="work-priority" title={'个人优先级 · '+priorities[value]} data-level={value}>
    <svg width="17" height="17" viewBox="0 0 18 18" fill="currentColor" aria-hidden>
      {value===4?<><rect width="16" height="16" x="1" y="1" rx="4"/>
        <path stroke="white" d="M9 5v5m0 2.4v.1" strokeWidth="1.7" strokeLinecap="round"/></>
        :[0,1,2].map(i=><rect key={i} rx=".8" x={2+i*5} y={11-i*4} width="3.4" height={4+i*4} opacity={i<value?1:.22}/>)}
    </svg>
    <select aria-label={task.id+' 个人优先级'} value={value} onChange={e=>change(task.id,{priority:Number(e.target.value)})}>
      {priorities.map((name,i)=><option key={i} value={i}>{name}</option>).reverse()}
    </select>
  </label>
}

export function MarkButton({task,change,kind}:ControlProps & {kind:'pin'|'watch'}) {
  const pin=kind==='pin'
  const active=!!task.personal[kind]
  const label=(active?'取消':'')+(pin?'置顶':'关注')
  const Icon=pin?Pin:Star
  return <button type="button" className="work-icon work-mark-btn" aria-label={label+' '+task.id}
    aria-pressed={active} title={label} onClick={()=>change(task.id,pin?{pin:active?0:Date.now()}:{watch:!active})}>
    <Icon size={16} fill={active?'currentColor':'none'}/>
  </button>
}

export function Status({task:t}:{task:Tracked}) {
  const idx=t.type==='REQ' ? t.personal.phase??0 : t.status==='待分诊'?0:t.status==='待验证'?4:2
  const Icon=finished(t)?CircleCheck:[CircleDashed,CircleDot,CircleGauge,CircleFadingArrowUp,CircleFadingArrowUp][idx]??Circle
  return <span className="work-status" data-state={finished(t)?'done':idx===0?'todo':'active'}><Icon size={15}/>{stage(t)}</span>
}

export function Roadmap({task,change}:ControlProps) {
  const current=task.personal.phase??0
  return <div className="work-road" role="group" aria-label={task.id+' 个人开发阶段'}>
    {phases.map((name,i)=><button key={name} data-past={i<current} aria-pressed={i===current}
      title={'设置个人阶段为'+name} onClick={()=>change(task.id,{phase:i})}>
      <i>{i<current && <Check size={10} strokeWidth={3}/>}</i><span>{name}</span>
    </button>)}
  </div>
}
