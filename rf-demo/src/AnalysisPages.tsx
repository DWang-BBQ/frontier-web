import { useState, type CSSProperties } from 'react'
import { ArrowUpRight, ChevronRight, CodeXml, FileCode2, GitFork, Play, Search } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { compareSamples, cpSets, logEntries, modules, neighbors } from './analysis'
import { descriptions } from './catalog'
import { workflows, type Env, type Launch, type Run } from './runs'

interface Props {
  kind: 'graphify' | 'cp' | 'logs'
  runs: Run[]
  taskId: string
  preset?: Run
  env: Env
  start: (input:Launch) => void
  open: (id:string) => void
  visit: (page:'review' | 'dt' | 'board', taskId:string) => void
}

function Architecture({ selected, choose, visit, taskId }:{
  selected: number; choose:(i:number)=>void; visit:Props['visit']; taskId:string
}) {
  const focus = modules[selected]
  const { upstream, downstream } = neighbors(selected)
  const related = [...upstream, ...downstream]
  const links = (title:string, indexes:number[]) => <section>
    <h3>{title} <span>{indexes.length}</span></h3>
    {indexes.length === 0 ? <small>无直接{title}</small> : indexes.map(i => <button key={i} onClick={()=>choose(i)}>
      {modules[i].name}<ChevronRight size={15}/></button>)}
  </section>
  return <div className="architecture">
    <section className="wb-card arch-map">
      <div className="wb-row">
        <h2 className="wb-inline"><GitFork size={16}/>rf_dpd_core</h2><span>调用方 → 依赖模块</span>
      </div>
      <div className="arch-grid">
        <svg width="100%" height="100%" viewBox="0 0 800 400" preserveAspectRatio="none" aria-hidden="true">
          <g>{modules.flatMap((src,i) => src.deps.map(j => {
            const dest = modules[j]
            const active = selected === i || selected === j
            const x = src.x * 100, y = src.y * 100, endX = dest.x * 100, endY = dest.y * 100
            const d = j === 5 && i === 1 ? 'M300 100 C400 -14 700 -14 700 200' :
              `M${x} ${y} C${x+140} ${y} ${endX-140} ${endY} ${endX} ${endY}`
            return <path key={i+'-'+j} d={d} vectorEffect="non-scaling-stroke" fill="none"
              stroke={active ? '#5681ef' : '#c7d4eb'} strokeWidth={active ? 2 : 1.4}/>
          }))}</g>
        </svg>
        {modules.map((m,i) => <button key={m.file} style={{'--x':m.x/8*100+'%', '--y':m.y/4*100+'%'} as CSSProperties}
          aria-pressed={i===selected} data-related={related.includes(i)} onClick={() => choose(i)}>
          <FileCode2 size={17}/><strong>{m.name}</strong><small>{m.file.split('/').at(-1)}</small>
        </button>)}
      </div>
      <div className="arch-key"><span>当前模块</span><span>直接关联</span><span>其他模块</span></div>
    </section>
    <aside className="wb-card arch-info">
      <div className="wb-row"><h2>{focus.name}</h2><CodeXml size={18}/></div>
      <code>{focus.file}</code><strong>{focus.symbol}()</strong>
      <p>{focus.note}</p>
      {links('上游调用方', upstream)}
      {links('下游依赖', downstream)}
      {focus.task && <div className="wb-inline">
        <button className="wb-btn" onClick={()=>visit('review',taskId)}>Review <ArrowUpRight size={14}/></button>
        <button className="wb-btn" onClick={()=>visit('dt',taskId)}>DT 门禁 <ArrowUpRight size={14}/></button>
      </div>}
    </aside>
  </div>
}

function Samples({ selection, choose, reference, changeRef }:{
  selection:string; choose:(v:string)=>void; reference:'A'|'B'; changeRef:(v:'A'|'B')=>void
}) {
  const [cursor, move] = useState(24)
  const { data, direction } = compareSamples(selection,reference)
  const point = data[cursor]
  const axisWidth = 36, rightMargin = 15
  function pickPower(e:React.MouseEvent<HTMLDivElement>) {
    const bounds = e.currentTarget.getBoundingClientRect()
    const fraction = (e.clientX - bounds.left - axisWidth) / (bounds.width - axisWidth - rightMargin)
    move(Math.round(Math.max(0,Math.min(1,fraction)) * (data.length-1)))
  }
  const chart = (key:'amplitude'|'phase',title:string,unit:string,color:string) =>
    <div className="cp-plot">
      <div className="wb-row"><h3>{title} <small>{direction}</small></h3><strong style={{color}}>{point[key].toFixed(2)} {unit}</strong></div>
      <div className="sample-chart" onClick={pickPower}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{right:rightMargin,top:12}} syncId="cp">
            <CartesianGrid stroke="#e4eaf4" strokeDasharray="4 5" vertical={false}/>
            <XAxis dataKey="pin" type="number" domain={['dataMin','dataMax']} tick={{fontSize:11}} tickLine={false}/>
            <YAxis width={axisWidth} tick={{fontSize:11}} tickLine={false} domain={['auto','auto']}/>
            <ReferenceLine x={point.pin} stroke="#9eacce" strokeDasharray="4 4"/>
            <ReferenceDot x={point.pin} y={point[key]} r={5} fill={color} stroke="white" strokeWidth={2}/>
            <Tooltip labelFormatter={x => 'Pin '+x+' dBm'}/>
            <Line dataKey={key} name={title} unit={unit} isAnimationActive={false} stroke={color} strokeWidth={2.4} dot={false}/>
          </LineChart>
        </ResponsiveContainer>
      </div>
      <small>输入功率 Pin (dBm)</small>
    </div>
  return <section className="wb-card sample-panel">
    <div className="wb-row">
      <select aria-label="供方样例" value={selection} onChange={e=>choose(e.target.value)}>
        {cpSets.map(name=><option key={name}>{name}</option>)}
      </select>
      <div className="wb-inline">参考路<div className="wb-tabs">{(['A','B'] as const).map(r =>
        <button key={r} aria-pressed={reference===r} onClick={()=>changeRef(r)}>{r} 路</button>)}</div></div>
    </div>
    <div className="cp-plots">
      {chart('amplitude','幅差','dB','#3263df')}
      {chart('phase','相差','°','#0c9686')}
    </div>
    <div className="cp-cursor">
      <label>Pin <strong>{point.pin.toFixed(1)} dBm</strong>
        <input type="range" aria-label="扫功率采样点" min={0} max={data.length-1} value={cursor} onChange={e=>move(+e.target.value)}/>
      </label>
      <span>A 路　{point.aDb.toFixed(2)} dB　{point.aDeg.toFixed(2)}°</span>
      <span>B 路　{point.bDb.toFixed(2)} dB　{point.bDeg.toFixed(2)}°</span>
    </div>
    <small>幅度使用相同的 dB 基准，相差折返至 [−180°, 180°)。点击曲线或拖动滑块查看同一功率点的两路输入。</small>
  </section>
}

export function AnalysisPage({kind,runs,taskId,preset,env,start,open,visit}:Props) {
  const saved = preset?.kind === kind ? preset.analysis : undefined
  const sources = runs.filter(r => r.kind === 'board')
  const suggested = sources.find(r => r.id === preset?.id || taskId && !preset && r.taskId === taskId)
  const [selection, select] = useState(saved?.selection ?? (kind === 'logs' ? (suggested ?? sources[0])?.id :
    kind === 'cp' ? cpSets[0] : (modules.find(m => m.task && m.task === taskId) ?? modules[1]).file))
  const [level, setLevel] = useState(saved?.level ?? '全部')
  const [reference, changeRef] = useState(saved?.reference ?? 'A')
  const [query, setQuery] = useState(saved?.query ?? '')
  const source = sources.find(r=>r.id===selection)
  const entries = logEntries(source?.events ?? [],level,query)
  const selected = Math.max(0,modules.findIndex(m => m.file === selection))
  const current = modules[selected]
  const linked = kind === 'logs' ? source?.taskId ?? '' : kind === 'graphify' ? taskId || current.task || '' : taskId
  function submit() {
    const input = kind === 'graphify' ? 'rf_dpd_core · ' + current.file : kind === 'cp' ? selection + ' · 参考路 ' + reference :
      [selection,level,query.trim()].filter(Boolean).join(' · ')
    const analysis = kind === 'logs' ? {selection, level, query, events:source?.events} : kind === 'cp' ? {selection,reference} : {selection}
    start({ kind, env, taskId:linked, title:workflows[kind] + ' · ' + (kind==='graphify'?current.name:selection), input, analysis })
  }
  return <>
    <div className="wb-title">
      <div><h1>{workflows[kind]}</h1><p>{descriptions[kind]}</p></div>
      <div className="wb-inline">
        <span className="demo-mark">{kind==='logs'?'模拟运行记录':kind==='graphify'?'示例代码库':'模拟数据'}</span>
        <button className="wb-btn primary" disabled={kind==='logs' && !source} onClick={submit}><Play size={14}/>模拟生成报告</button>
      </div>
    </div>
    {kind === 'graphify' && <Architecture selected={selected} choose={i=>select(modules[i].file)} visit={visit} taskId={linked}/>}
    {kind === 'cp' && <Samples selection={selection} choose={select} reference={reference} changeRef={changeRef}/>}
    {kind === 'logs' && <section className="wb-card log-panel">
      <div className="wb-row"><h2>射频 UT 运行记录</h2>
        <button className="wb-link" onClick={()=>visit('board',linked)}>发起射频 UT <ArrowUpRight size={15}/></button>
      </div>
      {source ? <>
        <div className="log-source">
          <select aria-label="选择射频 UT 运行" value={source.id} onChange={e=>select(e.target.value)}>
            {sources.map(r=><option key={r.id} value={r.id}>{r.id} · {r.input} · {r.taskId}</option>)}
          </select>
          <button className="wb-link" onClick={()=>open(source.id)}>运行详情<ChevronRight size={15}/></button>
        </div>
        <div className="wb-row">
          <div className="wb-tabs">{['全部','INFO','WARN','ERROR'].map(l=>
            <button key={l} aria-pressed={level===l} onClick={()=>setLevel(l)}>{l}</button>)}</div>
          <label><Search size={16}/><input type="search" aria-label="搜索日志" placeholder="搜索时间、事件或指标" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        </div>
        <div className="event-list">{entries.map(({message,time,severity},i)=><div key={i}>
          <time>{time}</time><strong data-level={severity}>{severity}</strong><span>{message}</span></div>)}
          {!entries.length && <p className="wb-empty">没有匹配的事件</p>}
        </div>
        <small>显示 {entries.length} / {source.events.length} 条事件</small>
      </> : <p className="wb-empty">还没有射频 UT 运行记录</p>}
    </section>}
  </>
}
