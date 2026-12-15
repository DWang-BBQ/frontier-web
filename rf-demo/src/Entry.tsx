import { useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronRight, GitFork, LayoutTemplate, List, MessageCircle, Sparkles, Workflow } from 'lucide-react'
import { FlowIcon } from './Launch'
import { RunBadge } from './Dashboard'
import { plans, toolGroups, workflows, type Run, type Tool } from './runs'
import { suggest, type Draft } from './planning'
import { descriptions } from './catalog'

function Emblem({ chat=false }:{chat?:boolean}) {
  return <svg className="entry-emblem" viewBox="0 0 240 220" aria-hidden="true">
    {chat ? <>
      <defs>
        <linearGradient id="loop" x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#bc7bfb"/><stop offset=".48" stopColor="#6558ef"/><stop offset="1" stopColor="#4ebdec"/>
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#loop)" strokeWidth="1.3">
        {Array.from({length:32},(_,i)=><ellipse key={i} cx="120" cy="110" rx="84" ry="44" opacity=".58" transform={'rotate('+i*5.625+' 120 110)'}/>)}
      </g>
      <path fill="url(#loop)" d="M120 79Q123 107 150 110Q123 113 120 141Q117 113 90 110Q117 107 120 79"/>
    </> : <>
      <defs>
        <linearGradient id="chip" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#4cd3cb"/><stop offset="1" stopColor="#4c77fa"/>
        </linearGradient>
      </defs>
      {[2,1,0].map(i=><g key={i} transform={`matrix(.85 .46 -.85 .46 120 ${76+i*34})`}>
        <rect x="-54" y="-54" width="108" height="108" rx="15" fill="url(#chip)" opacity={.74-i*.17} stroke="#337de1" strokeWidth="2"/>
        <rect x="-46" y="-46" width="92" height="92" rx="10" stroke="white" fill="none" opacity=".65"/>
        {i===0 && <g fill="white"><path d="M-25 0H25M0 -25V25" stroke="white" strokeWidth="2"/>
          <circle r="10"/>{[0,90,180,270].map(r=><circle key={r} transform={'rotate('+r+')'} cy="-28" r="5"/>)}</g>}
      </g>)}
    </>}
  </svg>
}

export function Home({ runs, open, visit }:{runs:Run[]; open:(id:string)=>void; visit:(k:'chat'|'workflow'|'runs')=>void}) {
  return <div className="entry">
    <div className="entry-title"><p>欢迎回来，林工</p><h1>让想法，<em>变成算法。</em></h1></div>
    <div className="entry-doors">
      <button onClick={()=>visit('chat')}>
        <span><MessageCircle size={16}/>Chat</span><strong>智能对话</strong>
        <p>就从想法出发。</p><b>开始对话 <ArrowRight size={15}/></b><Emblem chat/>
      </button>
      <button onClick={()=>visit('workflow')}>
        <span><Workflow size={16}/>Workflow</span><strong>工作流</strong>
        <p>每一段信号，都值得探索。</p><b>进入工作流 <ArrowRight size={15}/></b><Emblem/>
      </button>
    </div>
    <div className="entry-recent">
      <div className="wb-row"><h2>近期运行</h2><button className="wb-link" onClick={()=>visit('runs')}>运行中心<ChevronRight size={15}/></button></div>
      {runs.slice(0,3).map(r=><button key={r.id} onClick={()=>open(r.id)}>
        <FlowIcon kind={r.kind}/><span>{r.title}</span><RunBadge run={r}/><ArrowUpRight size={15}/>
      </button>)}
    </div>
  </div>
}

const examples = ['查看 DPD 的代码架构','对 ISS-048 分别做 Review 和 DT','查看射频 UT 日志','分析 LMBA 双路幅相','对比 63 和 95 抽头 FIR']

function Plan({draft,open}:{draft:Draft;open:()=>void}) {
  const { kind, taps } = draft
  const [map, setMap] = useState(false)
  const [step, setStep] = useState(0)
  const steps = plans[kind]
  const label = workflows[kind] + (taps === undefined ? '' : ' · ' + taps + ' 抽头')
  return <section className="wb-card draft">
    <div className="wb-row">
      <h2 className="wb-inline"><FlowIcon kind={kind}/>{label}</h2>
      <div className="wb-tabs">
        <button aria-pressed={!map} onClick={()=>setMap(false)}><List size={14}/>步骤</button>
        <button aria-pressed={map} onClick={()=>setMap(true)}><GitFork size={14}/>画布预览</button>
      </div>
    </div>
    <div className={map?'draft-map':'draft-list'}>
      {steps.map((s,i)=><button key={s.name} aria-pressed={step===i} onClick={()=>setStep(i)}>
        <b>{String(i+1).padStart(2,'0')}</b><span>{s.name}</span><small>{s.agent}</small>{s.approval && <em>需确认</em>}
      </button>)}
    </div>
    <div className="wb-row draft-footer">
      <span>产出 · {steps[step].output}</span>
      <button className="wb-btn primary" onClick={open}>打开{workflows[kind]}<ArrowRight size={14}/></button>
    </div>
  </section>
}

export function Planner({chat,taskIds,open}:{chat:boolean;taskIds:string[];open:(draft:Draft,id:string)=>void}) {
  const [agent, setAgent] = useState(chat)
  const [kind, select] = useState<Tool>('fir')
  const [query, setQuery] = useState(chat?'':examples[1])
  const [submitted, submit] = useState('')
  const drafts = agent ? suggest(submitted) : [{kind}]
  const ticket = agent ? submitted.toUpperCase().match(/(?:REQ|ISS)-[0-9]+/)?.[0] ?? '' : ''
  const missing = ticket && !taskIds.includes(ticket)
  return <div className="entry planning">
    <div className="entry-title"><p>{chat?'Chat':'Workflow'}</p><h1>{chat?<>就从想法<em>出发。</em></>:<>每一段信号，<em>都值得探索。</em></>}</h1></div>
    <div className="wb-card plan-source">
      {!chat && <div className="plan-tabs">
        <button aria-pressed={!agent} onClick={()=>setAgent(false)}><LayoutTemplate size={16}/>从模板开始</button>
        <button aria-pressed={agent} onClick={()=>setAgent(true)}><Sparkles size={16}/>让 Agent 规划</button>
      </div>}
      {agent ? <form onSubmit={e=>{e.preventDefault();submit(query.trim())}}>
        <textarea rows={2} aria-label="描述目标" placeholder="想验证什么？试试分析一段射频 UT 日志…" value={query}
          onChange={e=>{setQuery(e.target.value);submit('')}}/>
        <div className="wb-row"><small>本地规则演示 · 确认后再启动模拟任务</small>
          <button type="submit" className="wb-btn primary" disabled={!query.trim()}>{chat?'发送':'生成计划'}<ArrowRight size={15}/></button>
        </div>
        <div className="plan-examples">{examples.map(q=><button key={q} type="button" onClick={()=>{setQuery(q);submit(q)}}>{q}</button>)}</div>
      </form> : <div className="plan-select">
        <select aria-label="工作流模板" value={kind} onChange={e=>select(e.target.value as Tool)}>
          {toolGroups.map(([group,keys])=><optgroup key={group} label={group}>{keys.map(k=><option key={k} value={k}>{workflows[k]}</option>)}</optgroup>)}
        </select><p>{descriptions[kind]}</p>
      </div>}
    </div>
    {agent && submitted && <p role="status" className="plan-reply">{missing ? '未找到工单 '+ticket+'，请检查编号。' :
      !drafts.length ? '暂未匹配到流程，请试试上面的示例。' :
      (ticket ? ticket+' · ' : '')+'建议使用 '+drafts.map(d=>workflows[d.kind]+(d.taps?'（'+d.taps+' 抽头）':'')).join('、')+'。'+(drafts.length>1?'可分别打开并配置。':'')}</p>}
    {!missing && drafts.map(d=><Plan key={d.kind+d.taps} draft={d} open={()=>open(d,ticket)}/>)}
  </div>
}
