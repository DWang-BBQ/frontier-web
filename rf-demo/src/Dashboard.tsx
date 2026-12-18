import { useClock } from './useClock'
import { useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDashed, Clock3, FilePenLine, Monitor, Radio, Server, ShieldAlert, TriangleAlert } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { INITIAL_PA_DATASETS } from './data'
import { FlowIcon } from './Launch'
import { environments, pendingRuns, planFor, progress, stateLabel, verdict, type Run } from './runs'

export function RunBadge({ run }: {run: Run}) {
  return <span className={'run-badge ' + (verdict(run) ? 'blocked' : run.phase)}><i/>{stateLabel(run)}</span>
}

function Spectrum({ showPa }: {showPa: (id: string) => void}) {
  const [selected, select] = useState(0)
  const [on, setOn] = useState(true)
  const [off, setOff] = useState(true)
  const current = INITIAL_PA_DATASETS[selected]
  const m = current.metrics!
  const stats = [['左邻道 ACLR', m.aclrLeft.after], ['右邻道 ACLR', m.aclrRight.after], ['EVM', m.evm.after], ['PAE', m.pae.after]]
  return <section className="wb-card spectrum">
    <div className="wb-row chart-title">
      <h2>PA 频谱对比</h2>
      <div className="wb-inline">
        <label><select value={selected} aria-label="切换对比数据" onChange={e => select(+e.target.value)}>
          <option value={0}>n78 · 100 MHz</option><option value={1}>85 °C · 高温突发</option><option value={2}>双载波 · 200 MHz</option>
        </select><ChevronDown size={14}/></label>
        <button className="wb-icon" onClick={() => showPa(current.id)} aria-label="在 PA 分析台打开"><ArrowUpRight size={18}/></button>
      </div>
    </div>
    <div className="rf-stats">
      {stats.map(([label,v], i) => <div key={label}><small>{label}</small>
        <strong className={i === 1 && !selected ? 'warn' : ''}>{parseFloat(v)}<span>{i < 2 ? 'dBc' : '%'}</span>
          {i === 1 && !selected && <TriangleAlert aria-label="右邻道超标" size={15}/>}
        </strong>
      </div>)}
    </div>
    <div className="chart-key"><small>dBm/Hz</small>
      <button aria-pressed={off} onClick={() => { if(!on) setOn(true); setOff(!off) }}>DPD 前</button>
      <button aria-pressed={on} onClick={() => { if(!off) setOff(true); setOn(!on) }}>DPD 后</button>
    </div>
    <div className="main-spectrum">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={current.spectrum} margin={{ left: -19, right: 18, top: 6, bottom: 0 }}>
          <defs>
            <linearGradient id="rf-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#5384fc" stopOpacity={.27}/>
              <stop offset="1" stopColor="#5384fc" stopOpacity={.01}/>
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 4" stroke="#e2e8f1" vertical={true}/>
          <XAxis dataKey="x" type="number" domain={['dataMin','dataMax']} tickCount={7} tick={{fontSize:11, fill:'#8190a7'}} axisLine={false} tickLine={false} tickMargin={8}/>
          <YAxis ticks={[-90,-70,-50,-30,-10]} domain={[-90,-4]} tick={{fontSize:11, fill:'#8190a7'}} axisLine={false} tickLine={false}/>
          <Tooltip labelFormatter={x => x + ' MHz'} contentStyle={{borderRadius:8,fontSize:12,border:'1px solid #e2e8f1'}}/>
          {off && <Area name="DPD 前" dataKey="before" isAnimationActive={false} fill="none" stroke="#93a4bd" strokeWidth={1.65} strokeDasharray="5 3"/>}
          {on && <Area name="DPD 后" dataKey="after" baseValue={-90} isAnimationActive={false} fill="url(#rf-fill)" stroke="#3264ef" strokeWidth={1.65}/>}
        </AreaChart>
      </ResponsiveContainer>
    </div>
    <div className="chart-axis">频偏 (MHz)</div>
  </section>
}

export function Inbox({ runs, open, full = false }: {runs: Run[]; open: (id:string) => void; full?: boolean}) {
  const pending = pendingRuns(runs)
  return <section className="wb-card inbox">
    <h2>待我处理 <span>{pending.length}</span></h2>
    {pending.length === 0 && <div className="wb-empty"><CircleCheck size={22}/>暂无待办</div>}
    <div className={full ? '' : 'inbox-short'}>
      {pending.map(r => {
        const waiting = r.phase === 'waiting'
        const board = r.kind === 'board'
        const Icon = waiting ? FilePenLine : r.phase === 'failed' ? CircleAlert : board ? Radio : ShieldAlert
        return <button key={r.id} onClick={() => open(r.id)}>
          <span className={'todo-icon ' + (waiting ? 'confirm' : board ? 'measure' : 'warn')}><Icon size={18}/></span>
          <div><strong>{waiting ? planFor(r)[r.step - 1].approval : r.phase === 'failed' ? '任务执行超时' : verdict(r)}</strong>
            <small>{r.taskId || r.id} · {r.title}</small></div>
          <ChevronRight size={16}/>
        </button>
      })}
    </div>
  </section>
}

export function RunTable({ runs, open, more }: {runs:Run[]; open:(id:string)=>void; more?:()=>void}) {
  const now = useClock(runs.some(r=>r.phase==='running'))
  const [tab, filter] = useState(0)
  const filtered = tab === 2 ? pendingRuns(runs) : runs.filter(r => {
    if (tab === 1) return r.phase === 'running'
    if (tab === 3) return !!verdict(r) || r.phase === 'failed'
    if (tab === 4) return r.phase === 'done' && !verdict(r)
    if (tab === 5) return r.phase === 'cancelled' || r.phase === 'rejected'
    return true
  })
  const visible = more ? filtered.slice(0, 5) : filtered
  return <section className="wb-card run-table">
    <div className="wb-row table-title">
        <h2>{more ? '近期运行' : '模拟任务'}</h2>
      {more ? <button className="wb-link" onClick={more}>查看全部<ChevronRight size={14}/></button> :
        <div className="wb-tabs">{['全部','运行中','待处理','异常','已完成','已终止'].map((t,i) =>
          <button key={t} aria-pressed={tab === i} onClick={() => filter(i)}>{t}</button>)}</div>}
    </div>
    <div className="run-grid run-head"><span>任务名称</span><span>PR / DTS</span><span>执行环境</span><span>当前步骤</span><span>进度</span><span>状态</span><span/></div>
    {visible.map(r => {
      const steps = planFor(r)
      const pct = progress(r, now)
      const current = r.phase === 'waiting' ? steps[r.step-1].approval : r.phase === 'done' ? verdict(r) ? '验收未通过' : '产物已归档' : steps[r.step]?.name
      return <button key={r.id} className="run-grid run-line" onClick={() => open(r.id)}>
        <span className="run-name"><FlowIcon kind={r.kind}/><span>{r.title}<small>{r.id}</small></span></span>
        <span className="run-ticket">{r.taskId || '独立实验'}</span>
        <span className="wb-inline">{r.env === 'linux' ? <Server size={14}/> : <Monitor size={14}/>}{environments[r.env]}</span>
        <span className="run-stage">{current}</span>
        <span className={'run-progress ' + (verdict(r) ? 'blocked' : r.phase)}><i><b style={{width:pct + '%'}}/></i>{pct}%</span>
        <RunBadge run={r}/><ChevronRight size={16}/>
      </button>
    })}
    {!visible.length && <div className="wb-empty"><CircleDashed size={20}/>暂无相关任务</div>}
  </section>
}

export function Dashboard({runs, open, more, showPa}: {runs:Run[]; open:(id:string)=>void; more:()=>void; showPa:(id:string)=>void}) {
  return <>
    <div className="dash-top"><Spectrum showPa={showPa}/><Inbox runs={runs} open={open}/></div>
    <RunTable runs={runs} open={open} more={more}/>
  </>
}

export function TaskCount({runs}:{runs:Run[]}) {
  const n = pendingRuns(runs).length
  return <>{n > 0 && <i className="bell-mark"/>}<span className="sr-only">待办 {n} 条</span></>
}

export function Running({runs,reviews=0}:{runs:Run[];reviews?:number}) {
  const n = runs.filter(r => r.phase === 'running').length + reviews
  return <span className="wb-inline"><Clock3 size={14}/>{n} 个运行中</span>
}
