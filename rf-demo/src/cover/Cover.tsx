import { useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react'
import { stateLabel, verdict, workflows, type Run } from '../runs'
import { PROFILE_NAME } from '../data'
import { Signal } from './Signal'
import './cover.css'

const illustrations = [
  {title:'I/Q · 正交信号', mark:'RF', label:'正交信号的相位轨迹'},
  {title:'FIR · 冲激响应', mark:'FIR', label:'加窗后的离散抽头与包络'},
  {title:'LMBA · 双路输入', mark:'CP', label:'相位错开的两路输入'},
]

function DoorMark({chat}:{chat:boolean}) {
  return <svg className="cover-mark" viewBox="0 0 54 54" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
    {chat ? <>
      <path d="M5 27H10L14 17L19 38L25 7L31 46L36 20L40 27H49" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="46" cy="11" r="4" fill="var(--ember)" stroke="none"/>
    </> : <>
      <path d="M8 27C21 27 13 10 29 10H44M8 27C21 27 13 44 29 44H44M8 27H44"/>
      <rect x="3" y="22" width="10" height="10" fill="currentColor"/>
      <rect x="39" y="5" width="10" height="10" fill="var(--ember)" stroke="none"/>
      <rect x="39" y="22" width="10" height="10" fill="var(--folio)"/>
      <rect x="39" y="39" width="10" height="10" fill="var(--folio)"/>
    </>}
  </svg>
}

interface CoverProps {
  runs: Run[]
  open: (id:string) => void
  visit: (page:'chat' | 'workflow' | 'runs') => void
}

export function Cover({ runs, open, visit }:CoverProps) {
  const [selection, change] = useState<number | null>(null)
  const figure = selection ?? 0
  const cycle = (by:number) => change((figure+by+illustrations.length)%illustrations.length)
  return <div className="signal-cover">
    <section className="cover-art" data-cycled={selection !== null}>
      <Signal key={figure} figure={figure} mark={illustrations[figure].mark} label={illustrations[figure].label}/>
      <div className="cover-heading">
        <div className="cover-kicker"><i/>欢迎回来，{PROFILE_NAME}</div>
        <h1>让想法，<br/><strong>变成算法<span>。</span></strong></h1>
        <p>From ideas to algorithms.</p>
      </div>
      <div className="cover-controls">
        <span aria-live="polite"><b>0{figure+1}</b><i/> {illustrations[figure].title}</span>
        <button aria-label="上一张信号图" onClick={()=>cycle(-1)}><ArrowLeft size={18}/></button>
        <button aria-label="下一张信号图" onClick={()=>cycle(1)}><ArrowRight size={18}/></button>
      </div>
    </section>
    <div className="cover-doors">
      {(['chat','workflow'] as const).map((kind,i) =>
        <button key={kind} onClick={()=>visit(kind)}>
          <DoorMark chat={!i}/>
          <div><strong>{i?'Workflow':'Chat'}</strong><b>{i?'工作流':'智能对话'}</b>
            <p>{i?'一个想法，不止一条路。':'今天想聊点什么？'}</p></div>
          <ArrowUpRight size={27} strokeWidth={1.6}/>
        </button>)}
    </div>
    <section className="cover-history">
      <div><h2>近期运行</h2><button onClick={()=>visit('runs')}>运行中心 <ArrowUpRight size={15}/></button></div>
      {runs.slice(0,3).map(r=><button key={r.id} onClick={()=>open(r.id)}>
        <code>{r.id}</code><strong>{r.title}</strong><span>{workflows[r.kind]}</span>
        <small data-phase={verdict(r)?'blocked':r.phase}>{stateLabel(r)}</small><ArrowRight size={15}/>
      </button>)}
    </section>
  </div>
}
