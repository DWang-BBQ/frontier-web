import { useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, FileText, GitFork, LayoutTemplate, List, Sparkles } from 'lucide-react'
import { descriptions, icons } from './catalog'
import { Composer } from './Composer'
import { suggest, type Draft } from './planning'
import { plans, toolGroups, workflows, type Tool } from './runs'

const examples = ['对比 63 和 95 抽头 FIR', '对 ISS-048 分别做 Review 和 DT', '分析 LMBA 双路幅相']

function FlowMark() {
  return <svg className="workflow-mark" viewBox="0 0 224 84" fill="none" aria-hidden="true">
    <path d="M8 42H216M112 0V84" stroke="#c9c9c3" strokeDasharray="2 5"/>
    <path d="M8 42H52C84 42 78 12 110 12H164C191 12 186 42 216 42M52 42C84 42 78 72 110 72H164C191 72 186 42 216 42" stroke="currentColor"/>
    <path d="M52 42H216" stroke="var(--ember)" strokeWidth="1.7"/>
    <g fill="var(--folio)" stroke="currentColor" strokeWidth="1.4">
      <circle cx="8" cy="42" r="4"/><circle cx="112" cy="12" r="4"/><circle cx="112" cy="72" r="4"/>
    </g>
    <circle cx="52" cy="42" r="3" fill="currentColor"/>
    <rect x="107" y="37" width="10" height="10" fill="var(--ember)"/>
    <circle cx="216" cy="42" r="4.5" fill="currentColor"/>
  </svg>
}

interface PlanProps {
  draft: Draft
  open: () => void
  onTemplate?: (kind:Tool) => void
}

export function Plan({ draft, open, onTemplate }:PlanProps) {
  const { kind, taps } = draft
  const [map, setMap] = useState(false)
  const [step, setStep] = useState(0)
  const steps = plans[kind]
  const current = steps[step] ?? steps[0]
  const label = workflows[kind] + (taps === undefined ? '' : ' · ' + taps + ' 抽头')
  const Icon = icons[kind]
  return <section className="draft" aria-label={label+'执行计划'}>
    <header className="draft-head">
      <div>
        {onTemplate ? <label className="draft-title draft-picker">
          <Icon/><span>{label}</span><ChevronDown size={17}/>
          <select aria-label="工作流模板" value={kind} onChange={e=>{onTemplate(e.target.value as Tool);setStep(0)}}>
            {toolGroups.map(([group,keys]) => <optgroup key={group} label={group}>
              {keys.map(k => <option key={k} value={k}>{workflows[k]}</option>)}
            </optgroup>)}
          </select>
        </label> : <h2 className="draft-title"><Icon/>{label}</h2>}
        <p>{descriptions[kind]}</p>
      </div>
      <div className="draft-toggle" role="group" aria-label="计划视图">
        <button type="button" aria-pressed={!map} onClick={()=>setMap(false)}><List/>步骤</button>
        <button type="button" aria-pressed={map} onClick={()=>setMap(true)}><GitFork/>画布预览</button>
      </div>
    </header>
    <ol className={map?'draft-map':'draft-list'} aria-label={map?'只读画布':'执行步骤'}>
      {steps.map((s,i) => <li key={s.name}>
        <button type="button" aria-pressed={current===s} onClick={()=>setStep(i)}>
          <b>{String(i+1).padStart(2,'0')}</b>
          <span>{s.name}</span>
          <small>{s.agent}</small>
          {s.approval && <em>需确认</em>}
        </button>
        {map && i>0 && <ArrowRight aria-hidden="true"/>}
      </li>)}
    </ol>
    <footer className="draft-footer">
      <div aria-live="polite"><FileText size={16}/>产出 <strong>{current.output}</strong>
        {current.approval && <span>{current.approval}</span>}
      </div>
      <button type="button" onClick={open} aria-label={'打开'+workflows[kind]}>打开 {workflows[kind]}<ArrowRight size={16}/></button>
    </footer>
  </section>
}

interface PlannerProps {
  taskIds:string[]
  open:(draft:Draft,id:string)=>void
  intent?:string
}

export function Planner({ taskIds, open, intent }:PlannerProps) {
  const [agent, setAgent] = useState(!!intent?.trim())
  const [template, select] = useState<Tool>('fir')
  const [query, setQuery] = useState(intent ?? '')
  const [submitted, submit] = useState(intent?.trim() ?? '')
  const drafts = submitted ? suggest(submitted) : []
  const ticket = submitted.toUpperCase().match(/(?:REQ|ISS)-[0-9]+/)?.[0] ?? ''
  const missing = ticket && !taskIds.includes(ticket)

  function preview(text:string) {
    setQuery(text)
    submit(text.trim())
  }

  return <div className="planning">
    <header className="workflow-lead">
      <div>
        <p>Workflow</p>
        <h1>每一段信号，<strong>都值得探索<span>。</span></strong></h1>
      </div>
      <FlowMark/>
    </header>
    <div className="plan-tabs" role="group" aria-label="创建方式">
      <button type="button" aria-pressed={!agent} onClick={()=>setAgent(false)}><LayoutTemplate/>从模板开始</button>
      <button type="button" aria-pressed={agent} onClick={()=>setAgent(true)}><Sparkles/>让 Agent 规划</button>
    </div>
    {!agent ? <Plan draft={{kind:template}} open={()=>open({kind:template},'')} onTemplate={select}/> : <>
      <div className="plan-source">
        <Composer mode="workflow" value={query} onChange={value=>{setQuery(value);submit('')}}
          onSubmit={preview} autoFocus={!submitted} placeholder="描述你的目标，或输入 / 选择工具"/>
        <p>本地模拟 · 确认后再启动任务</p>
      </div>
      {submitted && <p role="status" className="plan-reply">{missing ? '未找到工单 '+ticket+'，请检查编号。' :
        drafts.length ? (ticket ? ticket+' · ' : '')+'已生成 '+drafts.length+' 份执行计划' :
        '暂未匹配到工具。输入 / 选择工具，或试试下面的示例。'}</p>}
      {!missing && drafts.map(d => <Plan key={d.kind+'-'+d.taps} draft={d} open={()=>open(d,ticket)}/>)}
      {(!drafts.length || missing) && <div className="plan-examples">
        {examples.map(text=><button type="button" key={text} onClick={()=>preview(text)}>
          {text}<ArrowUpRight size={15}/>
        </button>)}
      </div>}
    </>}
  </div>
}
