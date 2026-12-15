import type { Run } from './runs.ts'

// A small, inspectable sample graph. Links point from a caller to its dependency.
export const modules = [
  { name: 'RF 服务', file: 'src/rf/rf_service.c', symbol: 'rf_apply_config', note: '接收射频配置，协调状态机与信号处理。', x: 1, y: 2, deps: [1, 2] },
  { name: 'DPD 状态机', file: 'src/fsm/dpd_fsm.c', symbol: 'fsm_transition', note: '控制预失真状态切换，等待硬件反馈。', x: 3, y: 1, deps: [3, 5], task: 'ISS-048' },
  { name: '信号处理', file: 'src/dsp/rf_path.c', symbol: 'rf_process_block', note: '对齐输入数据，使用当前生效的系数。', x: 3, y: 3, deps: [3, 4] },
  { name: '系数管理', file: 'src/dpd/dpd_lut_update.c', symbol: 'dpd_commit_lut_bank', note: '管理两组 LUT，切换系数并等待确认。', x: 5, y: 1, deps: [5], task: 'REQ-012' },
  { name: '反馈采集', file: 'src/rf/feedback.c', symbol: 'rf_capture_read', note: '读取反馈数据，记录采集窗口。', x: 5, y: 3, deps: [5] },
  { name: '硬件抽象层', file: 'src/hal/rf_reg.c', symbol: 'reg_write', note: '提供寄存器访问与硬件状态查询接口。', x: 7, y: 2, deps: [] },
]

export function neighbors(index: number) {
  const upstream = modules.flatMap((m,i) => m.deps.includes(index) ? [i] : [])
  return { upstream, downstream: modules[index].deps }
}

export const cpSets = ['供方样例 01', '供方样例 02']
const round = (v:number) => Number(v.toFixed(2))
export function relativeInput(aDb:number,aDeg:number,bDb:number,bDeg:number,reference:'A'|'B') {
  const sign = reference === 'A' ? 1 : -1
  const delta = sign * (bDeg-aDeg)
  return { amplitude:round(sign*(bDb-aDb)), phase:((Math.round(delta*100)%36000+54000)%36000-18000)/100 }
}

// Synthetic measurements for the UI only. No supplier limits or LMBA model assumed.
export function compareSamples(selection:string, reference:'A'|'B'='A') {
  const alt = selection === cpSets[1]
  const data = Array.from({length:41},(_,i)=>{
    const pin = -20 + i/2
    const aDb = round(pin-1.4 - .35*Math.cos(i/9))
    const bDb = round(aDb - (alt?4:6) + (alt?3:5)/(1+Math.exp(-(i-22)/4)) + .12*Math.sin(i/4))
    const aDeg = round(18+3*Math.cos(i/8))
    const bDeg = round(aDeg+(alt?75:96) + 6*Math.sin(i/8) - (alt?6:18)*i/40)
    return {pin,aDb,bDb,aDeg,bDeg,...relativeInput(aDb,aDeg,bDb,bDeg,reference)}
  })
  const range = (k:'amplitude'|'phase') => {
    const values = data.map(p=>p[k])
    return Math.min(...values)+' 至 '+Math.max(...values)
  }
  const direction = reference === 'A' ? 'B − A' : 'A − B'
  const summary = `LMBA 双路输入 · ${direction}\n幅差 ${range('amplitude')} dB\n相差 ${range('phase')}°，按 [−180°, 180°) 折返。\n供方数据为模拟样例，未设验收阈值。`
  return {data, direction, summary}
}

export function logEntries(events: Run['events'], level = '全部', query = '') {
  return events.map(e => {
    const severity = /超时|超标|未通过|失败/.test(e.message) ? 'ERROR' : /等待|取消|退回/.test(e.message) ? 'WARN' : 'INFO'
    const time = new Date(e.at).toLocaleTimeString('zh-CN', { hour12:false })
    return { ...e, time, severity }
  }).filter(e => (level === '全部' || level === e.severity) &&
    [e.time,e.severity,e.message].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
}

export function analysisReports(run: Run) {
  const { selection = '', events = [], level, query } = run.analysis ?? {}
  if (run.kind === 'graphify') {
    const index = modules.findIndex(m => m.file === selection)
    const module = modules[index]
    const { upstream, downstream } = neighbors(index < 0 ? 0 : index)
    const names = (ids: number[]) => ids.map(i => modules[i].name).join('、') || '无'
    return [modules.map(m => m.name + ' · ' + m.file).join('\n'),
      modules.flatMap(m => m.deps.map(i => m.name + ' → ' + modules[i].name)).join('\n'),
      [module?.symbol, module?.note, '上游调用方 · ' + names(upstream), '下游依赖 · ' + names(downstream)].join('\n')]
  }
  if (run.kind === 'cp') {
    const { data, summary } = compareSamples(selection,run.analysis?.reference)
    return ['Pin (dBm), A (dB), A (°), B (dB), B (°)\n' + data.map(d => [d.pin,d.aDb,d.aDeg,d.bDb,d.bDeg].join(', ')).join('\n'),
      'Pin (dBm), 幅差 (dB), 相差 (°)\n' + data.map(d => [d.pin,d.amplitude,d.phase].join(', ')).join('\n'), summary]
  }
  const list = logEntries(events, level, query)
  return [selection + ' · 原始事件 ' + events.length + ' 条',
    list.map(e => [e.time,e.severity,e.message].join('  ')).join('\n') || '无匹配事件',
    `筛选结果共 ${list.length} 条，含 ${list.filter(e => e.severity === 'WARN').length} 条警告，${list.filter(e => e.severity === 'ERROR').length} 条错误。\n` +
      list.filter(e => e.severity !== 'INFO').map(e => e.message).join('\n')]
}
