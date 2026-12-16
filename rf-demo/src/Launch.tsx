import { useMemo, useState } from 'react'
import { Check, ChevronRight, Monitor, Play, Server, X } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { baseFir, design, validFir, type FirInput } from './fir'
import { environments, plans, toolGroups, workflows, type Env, type Flow, type Launch, type Run } from './runs'
import { descriptions, icons } from './catalog'
import type { WorkbenchTask } from './data'

export function FlowIcon({ kind }: { kind: Flow }) {
  const Icon = icons[kind]
  return <span className={'flow-icon ' + kind}><Icon size={18}/></span>
}

export function Picker({ select, close }: {select: (kind: Flow) => void; close: () => void}) {
  return <div className="wb-overlay" onClick={close}>
    <section className="wb-modal" role="dialog" aria-label="发起任务" onClick={e => e.stopPropagation()}>
      <div className="wb-row"><h2>发起任务</h2><button className="wb-icon" onClick={close} aria-label="关闭"><X size={18}/></button></div>
      {toolGroups.map(([group,keys]) => <div className="pick-group" key={group}>
        <h3>{group}</h3>
        {keys.map(k =>
        <button key={k} className="pick-flow" onClick={() => select(k)}>
          <FlowIcon kind={k}/><span>{workflows[k]}<small>{descriptions[k]}</small></span><ChevronRight size={16}/>
        </button>)}
      </div>)}
    </section>
  </div>
}

export function Environment({ env, set }: {env: Env; set: (env: Env) => void}) {
  return <label className="wb-env">
    {env === 'local' ? <Monitor size={15}/> : <Server size={15}/>}
    <select aria-label="模拟执行环境" value={env} onChange={e => set(e.target.value as Env)}>
      <option value="local">本机运行</option><option value="linux">Linux 调试</option>
    </select>
  </label>
}

export function FirPlot({ params }: {params: FirInput}) {
  const preview = useMemo(() => design(params), [params])
  const [impulse, setImpulse] = useState(false)
  if (!preview) return <div className="panel-note">请检查参数。截止频率需在 0 与采样率的一半之间，抽头数为 3 到 255 的奇数。</div>
  const data: { index?: number; mhz?: number; float: number; fixed:number }[] = impulse ? preview.floats.map((x, i) => ({ index: i, float: +x.toFixed(7), fixed: +(preview.fixed[i]/preview.scale).toFixed(7) })) : preview.response
  return <div className="wb-card wb-plot">
    <div className="wb-row"><h3>FIR 设计预览</h3>
      <div className="wb-tabs">{['频率响应', '冲激响应'].map((v,i) => <button key={v} aria-pressed={impulse === !!i} onClick={() => setImpulse(!!i)}>{v}</button>)}</div>
    </div>
    <div className="chart-key"><span>浮点</span><span>定点</span><small>{impulse ? '抽头序号 · 幅值' : '频率 MHz · 幅度 dB'}</small></div>
    <div style={{height:220}}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{right:impulse ? 14 : 30,top:8}}>
          <CartesianGrid stroke="#e5ebf3" strokeDasharray="3 4"/>
          <XAxis type="number" dataKey={impulse ? 'index' : 'mhz'} domain={[0, 'dataMax']} tick={{fontSize:11}} tickLine={false}/>
          <YAxis domain={impulse ? ["auto", "auto"] : [-120, 5]} ticks={impulse ? undefined : [-120,-100,-80,-60,-40,-20,0]} width={46} tick={{fontSize:11}} tickLine={false}/>
          <Tooltip/>
          <Line isAnimationActive={false} dataKey="float" name="浮点" stroke="#3266ed" strokeWidth={2} dot={false}/>
          <Line isAnimationActive={false} dataKey="fixed" name="定点" stroke="#11a58f" strokeDasharray="4 2" dot={false}/>
        </LineChart>
      </ResponsiveContainer>
    </div>
    <small>浏览器窗函数法示例 · 直流归一化 · Q1.{params.bits-1} · 仅供预览</small>
  </div>
}

interface SetupProps {
  kind: 'sdd' | 'fir' | 'board' | 'review' | 'dt'
  tasks: WorkbenchTask[]
  initialTask: string
  env: Env
  start: (x: Launch) => void
  runs: Run[]
  open: (id: string) => void
  preset?: Run
  taps?: number
}

export function Setup({ kind, tasks, initialTask, env, start, runs, open, preset, taps }: SetupProps) {
  const [taskId, setTask] = useState(preset?.taskId ?? (initialTask || (kind === 'fir' ? '' : tasks[0].id)))
  const [fir, setFir] = useState(preset?.fir ?? { ...baseFir, taps:taps ?? baseFir.taps })
  const [board, setBoard] = useState(preset?.kind === 'board' ? preset.input.split(' · ')[0] : 'RF-01')
  const labels = { board:'固件、工况与 UT 用例', review:'变更分支与基线', dt:'测试版本与 DT 用例范围', sdd:'补充要求（可选）', fir:'' }
  const defaults = { board:'B17 · 25 °C · ACLR / EVM', review:'feature/dpd → main', dt:'feature/dpd · DT 全量用例', sdd:'', fir:'' }
  const [details, setDetails] = useState(preset?.kind === 'board' ? preset.input.split(' · ').slice(1).join(' · ') :
    preset?.kind === 'review' && !preset.planVersion ? preset.input.split(' · ')[0] : preset?.input ?? defaults[kind])
  const [error, setError] = useState(false)
  const task = tasks.find(t => t.id === taskId)
  const plan = plans[kind]
  const isFir = kind === 'fir'
  const history = runs.filter(r => r.kind === kind && (!taskId || r.taskId === taskId)).slice(0,4)
  const busy = kind === 'board' && runs.some(r => r.kind === 'board' && ['running','waiting'].includes(r.phase) && r.input.split(' · ')[0] === board && r.env === env)
  const ok = (isFir ? validFir(fir) : !!task && (kind === 'sdd' || details.trim())) && !busy
  function submit() {
    if (!ok) return
    const input = isFir ? `${fir.fs} MS/s · ${fir.cutoff} MHz · ${fir.taps} taps · ${fir.window} · Q1.${fir.bits-1}` :
      kind === 'board' ? board + ' · ' + details.trim() : details.trim() || task!.spec
    const title = isFir ? `${fir.taps} 抽头 FIR 系数生成` : workflows[kind] + ' · ' + task?.title
    start({ kind, taskId, env, input, title, fir: isFir ? fir : undefined,
      dataset: kind === 'board' ? task?.linkedPaId ?? undefined : undefined, scenario: error ? 'error' : 'normal' })
  }
  return <>
    <div className="wb-title"><div><h1>{workflows[kind]}</h1><p>{descriptions[kind]}</p></div>
      <span className="demo-mark">模拟模式</span>
    </div>
    <div className="wb-setup">
      <div className="wb-stack">
        <section className="wb-card wb-form">
          <h3>{isFir ? 'FIR 低通滤波器' : '任务配置'}</h3>
          <label>关联工单<select value={taskId} onChange={e => setTask(e.target.value)}>
            {isFir && <option value="">独立实验</option>}
            {tasks.map(t => <option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
          </select></label>
          {task && <p>{task.spec}</p>}
          {isFir ? <div className="fir-grid">
            {([['fs','采样率 (MS/s)'],['cutoff','截止频率 (MHz)'],['taps','抽头数 (奇数)']] as const).map(([key,label]) =>
              <label key={key}>{label}<input type="number" step={key === 'taps' ? 2 : 'any'} min={key === 'taps' ? 3 : 0} value={fir[key] || ''} onChange={e => setFir({ ...fir, [key]: +e.target.value })}/></label>)}
            <label>窗函数<select value={fir.window} onChange={e => setFir({ ...fir, window: e.target.value as FirInput['window'] })}><option>Hamming</option><option>Blackman</option></select></label>
            <label>定点位宽<select value={fir.bits} onChange={e => setFir({ ...fir, bits: +e.target.value as 12 | 16 })}><option value={16}>16 bit · Q1.15</option><option value={12}>12 bit · Q1.11</option></select></label>
          </div> : <>
            {kind === 'board' && <label>单板<select value={board} onChange={e => setBoard(e.target.value)}><option>RF-01</option><option>RF-02</option></select></label>}
            <label>{labels[kind]}
              <textarea rows={3} value={details} onChange={e => setDetails(e.target.value)} placeholder="可补充验收指标、模块或测试要求"/>
            </label>
          </>}
          <label className="wb-check"><input type="checkbox" checked={error} onChange={e => setError(e.target.checked)}/>演示第二步连接超时</label>
          {busy && <p role="alert">{board} 已有待执行的验证，请切换板卡或结束原运行。</p>}
          <button className="wb-btn primary" disabled={!ok} onClick={submit}><Play size={15}/>启动{isFir ? ' FIR 仿真' : '模拟任务'}</button>
          <small>{environments[env]} · 仅在页面中演示，不调用外部服务或设备</small>
        </section>
        {history.length > 0 && <section className="wb-card wb-history"><h3>近期运行</h3>
          {history.map(r => <button key={r.id} onClick={() => open(r.id)}><span>{r.id} · {r.title}</span><ChevronRight size={15}/></button>)}
        </section>}
      </div>
      <div className="wb-stack">
        {isFir && <FirPlot params={fir}/>}
        <section className="wb-card wb-plan"><h3>执行计划</h3>
          {plan.map((s,i) => <div className="wb-step" key={s.name}><b>{i+1}</b>
            <div>{s.name}<small>{s.agent} · {s.output}</small></div>
            {s.approval ? <em><Check size={14}/>需确认</em> : null}
          </div>)}
        </section>
      </div>
    </div>
  </>
}
