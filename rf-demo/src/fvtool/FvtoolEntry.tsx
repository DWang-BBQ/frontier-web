import { useEffect, useState } from 'react'
import { Activity, ArrowUpRight, AudioLines, ChevronDown, ChevronRight, History, Layers, SlidersHorizontal, Upload } from 'lucide-react'
import { ComposerFrame, ComposerSubmit } from '../ComposerFrame'
import { fetchRecentDesigns, portable } from './api'
import { createBaseDraft, FVTOOL_PRESETS, suggestedDesignName, type FvtoolDraft } from './types'
import './entry.css'

interface EntryProps {
  initialTaps?: number
  online: boolean
  checking: boolean
  busy: boolean
  resume?: string
  onResume: () => void
  onStart: (draft: FvtoolDraft, calculate: boolean) => void
  onImport: () => void
  onRestore: (id: string) => Promise<void>
  onReconnect: () => void
}

function FilterMark() {
  const y = (x: number) => {
    const a = (x - 126) * Math.PI / 30
    return 79 - 61 * (a ? Math.sin(a) / a : 1)
  }
  const envelope = Array.from({ length: 227 }, (_, i) => `${i + 13},${y(i + 13).toFixed(2)}`).join(' ')
  return <svg viewBox="0 0 252 114" fill="none" aria-hidden="true">
    <path d="M11 79H240M126 6V106M35 94L212 16" stroke="#c0c1b8" strokeWidth=".8"/>
    <path d="M65 18V100M187 18V100M34 41H218" stroke="#c7c7c0" strokeDasharray="3 4"/>
    <polyline points={envelope} stroke="currentColor" strokeWidth="1.55"/>
    {Array.from({length:29}, (_, i) => {
      const x = 21 + i * 7.5
      const color = Math.abs(i - 14) < 2 ? 'var(--ember)' : 'currentColor'
      return <g key={i}>
        <path d={`M${x} 79V${y(x)}`} stroke={color} strokeWidth={i === 14 ? 2 : 1}/>
        {x > 96 && x < 156 && <circle cx={x} cy={y(x)} r={i === 14 ? 4 : 2.4} fill={color} stroke="var(--folio)"/>}
      </g>
    })}
    <g stroke="currentColor" fill="var(--folio)"><circle cx="96" cy="79" r="3"/><circle cx="156" cy="79" r="3"/></g>
  </svg>
}

type Recent = Awaited<ReturnType<typeof fetchRecentDesigns>>['designs']

export function FvtoolEntry({initialTaps, online, checking, busy, resume, onResume, onStart, onImport, onRestore, onReconnect}: EntryProps) {
  const [draft, setDraft] = useState(() => {
    const base = createBaseDraft(initialTaps)
    if (initialTaps !== undefined) base.mode = 'A'
    return base
  })
  const [recent, setRecent] = useState<Recent>([])
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  const fixed = draft.mode === 'A'
  const fir = draft.structure === 'fir'
  const pending = busy || opening
  const examples = expanded ? FVTOOL_PRESETS : FVTOOL_PRESETS.filter(p => ['t01','t05','t06-ellip'].includes(p.id))

  useEffect(() => {
    if (!online || busy) return
    let active = true
    fetchRecentDesigns(5).then(({designs}) => {
      if (active) setRecent(designs)
    }).catch(() => {
      if (active) setError('最近的方案暂时无法读取，仍可新建设计。')
    })
    return () => { active = false }
  }, [online, busy])

  async function restore(id: string) {
    setOpening(true)
    setError('')
    try { await onRestore(id) }
    catch (e) { setError((e as Error).message) }
    finally { setOpening(false) }
  }

  function change(patch: Partial<FvtoolDraft>) {
    setDraft(prev => ({...prev, ...patch}))
    setError('')
  }

  function start(calculate: boolean) {
    const {fpass, fstop} = draft.edges
    if (calculate && !(Number(fpass) > 0 && Number(fpass) < Number(fstop) && Number(fstop) < Number(draft.fsValue) / 2)) {
      setError('低通设计需要通带截止频率小于阻带起始频率，两者都在 0 和采样率的一半之间。')
      return
    }
    onStart({...draft, name: suggestedDesignName(draft)}, calculate)
  }

  function field(label: string, value: string, unit: string, edit: (v: string) => void, min = 0, step: number | 'any' = 'any') {
    return <label className="fv-spec">{label}
      <span>
        <input type="number" aria-label={label} value={value} required min={min} step={step}
          style={{width: Math.max(3, value.length + .3) + 'ch'}} onChange={e => edit(e.target.value)}/>
        <small>{unit}</small>
      </span>
    </label>
  }

  return <div className="rf-launch-page fv-entry">
    <header className="workflow-lead">
      <div><p>FVTool</p><h1>信号，<strong>也有形状<span>。</span></strong></h1></div>
      <FilterMark/>
    </header>
    <form className="rf-launch" onSubmit={e => { e.preventDefault(); if (online && !pending) start(true) }}>
      <fieldset disabled={pending}>
        <ComposerFrame>
          {field('通带截止', draft.edges.fpass, 'MHz', fpass => change({edges: {...draft.edges, fpass}}))}
          {field('阻带起始', draft.edges.fstop, 'MHz', fstop => change({edges: {...draft.edges, fstop}}))}
          {fixed ? fir
            ? field('抽头数', draft.taps, 'taps', taps => change({taps}), 3, 1)
            : field('总阶数', draft.totalOrder, '阶', totalOrder => change({totalOrder}), 1, 1)
            : field('通带纹波上限', draft.apassDb, 'dB', apassDb => change({apassDb}))}
          {field('阻带衰减下限', draft.astopDb, 'dB', astopDb => change({astopDb}))}
          <ComposerSubmit action="设计并分析" disabled={!online} busy={pending}/>
        </ComposerFrame>
        <div className="rf-launch-tools">
          <label className="rf-option"><AudioLines size={15}/>{fir ? 'FIR' : 'IIR'} 低通<ChevronDown size={13}/>
            <select aria-label="滤波器结构" value={draft.structure} onChange={e => change(e.target.value === 'fir'
              ? {structure:'fir', method:'equiripple'} : {structure:'iir', method:'elliptic'})}>
              <option value="fir">FIR 低通</option><option value="iir">IIR 低通</option>
            </select>
          </label>
          <label className="rf-option"><Layers size={15}/>{fixed ? (fir ? '固定抽头' : '固定阶数') : '自动定阶'}<ChevronDown size={13}/>
            <select aria-label="设计模式" value={draft.mode} onChange={e => change({mode:e.target.value as FvtoolDraft['mode']})}>
              <option value="B">自动定阶</option><option value="A">{fir ? '固定抽头' : '固定阶数'}</option>
            </select>
          </label>
          <label className="rf-option"><Activity size={15}/>采样率
            <input type="number" aria-label="采样率 MHz" value={draft.fsValue} required step="any" min="0"
              style={{width: Math.max(4, draft.fsValue.length + .4) + 'ch'}} onChange={e => change({fsValue:e.target.value})}/> MHz
          </label>
          <button className="rf-option" type="button" onClick={() => start(false)}><SlidersHorizontal size={15}/>更多参数</button>
          <button className="rf-option fv-entry-import" type="button" disabled={!online} onClick={onImport}><Upload size={15}/>导入系数</button>
        </div>
      </fieldset>
    </form>
    {!online && <div className="fv-connection" role="status">
      {checking ? '正在连接本地计算服务…' : portable ? '单文件版可浏览参数，计算请使用本地服务版。' :
        <>计算服务暂未连接。启动 python -m bridge.service 后可继续。<button type="button" onClick={onReconnect}>重新连接</button></>}
    </div>}
    {error && <div role="alert" className="fv-error-box">{error}</div>}
    {resume && <button type="button" className="fv-resume" onClick={onResume}><History size={15}/>继续调参 · {resume}<ArrowUpRight size={15}/></button>}
    {online && recent.length > 0 && <section className="fv-entry-list">
      <h2>最近的方案</h2>
      {recent.map(item => <button key={item.design_id} disabled={pending} onClick={() => void restore(item.design_id)}>
        <History size={16}/><code>{item.structure.toUpperCase()}</code>
        <span>{item.name}<small>{new Date(item.created_at).toLocaleString('zh-CN')} · {item.taps ? item.taps + ' 抽头' : item.order + ' 阶'}</small></span>
        {item.verdict_label}<ArrowUpRight size={15}/>
      </button>)}
    </section>}
    <section className="fv-entry-list">
      <h2>示例方案<button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起' : `全部 ${FVTOOL_PRESETS.length} 个`}<ChevronRight size={14}/>
      </button></h2>
      {examples.map(p => <button key={p.id} disabled={pending} onClick={() => onStart({...createBaseDraft(), ...p.draft}, false)}>
        <AudioLines size={16}/><code>{p.draft.structure?.toUpperCase()}</code>
        <span>{p.label}<small>{p.hint}</small></span>载入参数<ArrowUpRight size={15}/>
      </button>)}
    </section>
  </div>
}
