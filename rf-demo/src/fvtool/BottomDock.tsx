import { useState } from 'react'
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import {
  evaluateFilterAtOmega,
  formatDb,
  formatFreq,
  formatMargin,
  FREQ_UNIT_SCALE,
  type AnalysisResult,
  type DesignRecord,
  type FreqUnit,
  type MarkerPoint,
  type PinnedScheme,
} from './types'

type DockTab = 'acceptance' | 'compare' | 'coeffs' | 'info'

interface BottomDockProps {
  collapsed: boolean
  onToggleCollapse: () => void
  height?: number
  onResizeHeight: (h: number) => void
  currentRecord: DesignRecord | null
  currentAnalysis: AnalysisResult | null
  pinned: PinnedScheme[]
  freqUnit: FreqUnit
  normalizedAxis: boolean
  markers: MarkerPoint[]
  deltaA: number | null
  deltaB: number | null
  onSelectDelta: (slot: 'A' | 'B', id: number) => void
  onAddMarkerExact: (val: number) => void
  onDeleteMarker: (id: number) => void
  onClearMarkers: () => void
  onTogglePinnedVisible: (id: string) => void
  onRenamePinned: (id: string, name: string) => void
  onRemovePinned: (id: string) => void
  onRemeasurePinned: () => void
  remeasureBusy: boolean
  onRunSweptSine: () => void
  sweptBusy: boolean
  onExport: (format: 'json' | 'csv') => void
  copy: (value: string, message?: string) => void
}

const VERDICT_CLASS: Record<string, string> = {
  pass: 'is-pass',
  fail: 'is-fail',
  unset: 'is-unset',
  borderline: 'is-warn',
  indeterminate: 'is-unset',
}

export function BottomDock(props: BottomDockProps) {
  const {
    collapsed,
    onToggleCollapse,
    height,
    onResizeHeight,
    currentRecord,
    currentAnalysis,
    pinned,
    freqUnit,
    normalizedAxis,
    markers,
    deltaA,
    deltaB,
    onSelectDelta,
    onAddMarkerExact,
    onDeleteMarker,
    onClearMarkers,
    onTogglePinnedVisible,
    onRenamePinned,
    onRemovePinned,
    onRemeasurePinned,
    remeasureBusy,
    onRunSweptSine,
    sweptBusy,
    onExport,
    copy,
  } = props

  const [tab, setTab] = useState<DockTab>('acceptance')
  const [markInput, setMarkInput] = useState('')
  const [editingPinId, setEditingPinId] = useState('')
  const [editingPinName, setEditingPinName] = useState('')

  function startDragHeight(e: React.MouseEvent) {
    e.preventDefault()
    const startY = e.clientY
    const startH = e.currentTarget.parentElement!.getBoundingClientRect().height
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(138, Math.min(540, startH - (ev.clientY - startY)))
      onResizeHeight(next)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  function submitExactMark() {
    const val = Number(markInput)
    if (!markInput.trim() || !Number.isFinite(val)) return
    onAddMarkerExact(val)
    setMarkInput('')
  }

  const meas = currentRecord?.measurement ?? null
  const flt = currentRecord?.filter ?? null
  const swept = currentAnalysis?.swept_sine ?? null

  // Compute Marker table rows against currentRecord
  const markerRows = markers.map(mk => {
    if (!flt) return { mk, ev: null }
    const wRad =
      normalizedAxis || !flt.fs_hz
        ? mk.freqNorm * Math.PI
        : mk.freqHz !== null
          ? (2 * Math.PI * mk.freqHz) / flt.fs_hz
          : mk.freqNorm * Math.PI
    return { mk, ev: evaluateFilterAtOmega(flt, wRad) }
  })

  const rowA = markerRows.find(r => r.mk.id === deltaA)
  const rowB = markerRows.find(r => r.mk.id === deltaB)

  function copyCoeffsText() {
    if (!flt) return
    if (flt.structure === 'fir') {
      const lines = flt.b_real.map((re, i) =>
        flt.coefficient_type === 'complex' ? `${i}, ${re}, ${flt.b_imag[i] ?? 0}` : `${i}, ${re}`,
      )
      copy(lines.join('\n'), '已复制 FIR 浮点系数')
    } else {
      const lines = flt.sections.map(
        s => `S${s.section}: b=[${s.b0_re}, ${s.b1_re}, ${s.b2_re}] a=[${s.a0_re}, ${s.a1_re}, ${s.a2_re}]`,
      )
      copy(lines.join('\n'), '已复制 SOS 系数')
    }
  }

  return (
    <section className={'fv-dock' + (collapsed ? ' is-collapsed' : '')} style={collapsed ? undefined : { height }}>
      {!collapsed && <div className="fv-dock-resize" title="拖动调整底部高度" onMouseDown={startDragHeight} />}

      <header className="fv-dock-head">
        <div className="fv-dock-tabs" role="tablist">
          {(
            [
              ['acceptance', '指标验收与游标', markers.length > 0 ? String(markers.length) : ''],
              ['compare', '方案对比', String((currentRecord ? 1 : 0) + pinned.length)],
              ['coeffs', '浮点系数', flt ? (flt.structure === 'fir' ? `${flt.taps}T` : `${flt.sos_sections}S`) : ''],
              ['info', '计算信息与扫频', ''],
            ] as const
          ).map(([id, label, badge]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                setTab(id)
                if (collapsed) onToggleCollapse()
              }}
            >
              {label}
              {badge && <small>{badge}</small>}
            </button>
          ))}
        </div>

        <div className="fv-dock-right">
          {meas && (
            <span className={'fv-dot-status ' + (VERDICT_CLASS[meas.verdict] || 'is-unset')}>
              {meas.verdict_label}
            </span>
          )}
          <button type="button" className="fv-mini-btn" aria-label={collapsed ? '展开底部结果' : '折叠底部结果'} onClick={onToggleCollapse}>
            {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </header>

      {!collapsed && (
        <div className="fv-dock-body">
          {/* TAB 1: Acceptance & Markers */}
          {tab === 'acceptance' && (
            <div className="fv-dock-grid">
              {!meas ? (
                <div className="fv-empty-note">请先点击左侧「设计并分析」或导入滤波器系数。</div>
              ) : (
                <>
                  {/* Summary metrics strip */}
                  <div className="fv-kpi-row">
                    <div className="fv-kpi">
                      <small>最差通带纹波</small>
                      <strong className="fv-num">
                        {formatDb(meas.summary.worst_passband_ripple_db, 4)}
                        <em>余量 {formatMargin(meas.summary.worst_passband_ripple_margin_db, 4)}</em>
                      </strong>
                    </div>
                    <div className="fv-kpi">
                      <small>通带 0 dB 最大偏差</small>
                      <strong className="fv-num">
                        {formatDb(meas.summary.worst_passband_abs_gain_error_db, 4)}
                        <em>{meas.targets.check_abs_passband_gain ? '余量 ' + formatMargin(meas.summary.worst_passband_abs_gain_margin_db, 4) : '已关闭'}</em>
                      </strong>
                    </div>
                    <div className="fv-kpi">
                      <small>最小阻带衰减</small>
                      <strong className="fv-num">
                        {formatDb(meas.summary.min_stopband_attenuation_db, 2)}
                        <em>余量 {formatMargin(meas.summary.min_stopband_attenuation_margin_db, 2)}</em>
                      </strong>
                    </div>
                    <div className="fv-kpi">
                      <small>通带群时延</small>
                      <strong className="fv-num">
                        {meas.group_delay.mean_samples !== null ? `${meas.group_delay.mean_samples.toFixed(3)} samp` : '—'}
                        <em>
                          {meas.group_delay.mean_ns !== null
                            ? `${meas.group_delay.mean_ns.toFixed(2)} ns`
                            : ''}
                          {meas.group_delay.valid_coverage_ratio < 1 && ` · 有效 ${(meas.group_delay.valid_coverage_ratio * 100).toFixed(0)}%`}
                        </em>
                      </strong>
                    </div>
                  </div>
                  <div className="fv-structure-note">
                    <span>{meas.structure_info.taps !== null ? `L=${meas.structure_info.taps} (N=${meas.structure_info.order})` : `N=${meas.structure_info.order} (${meas.structure_info.sos_sections} SOS)`}</span>
                    <span className={meas.structure_info.is_stable ? '' : 'fv-neg'}>{meas.structure_info.is_stable ? `稳定 · r=${meas.structure_info.max_pole_radius.toFixed(4)}` : '不稳定'}</span>
                    <span>群时延有效率 {(meas.group_delay.valid_coverage_ratio * 100).toFixed(0)}%</span>
                    {meas.group_delay.peak_to_peak_samples !== null && <span>峰峰波动 {meas.group_delay.peak_to_peak_samples.toFixed(3)} samp</span>}
                  </div>

                  {meas.warnings.length > 0 && (
                    <div className="fv-warn-strip">
                      {meas.warnings.map((w, i) => (
                        <span key={i}>{w}</span>
                      ))}
                    </div>
                  )}

                  {/* Per-band table */}
                  {(meas.passbands.length > 0 || meas.stopbands.length > 0) && (
                    <div className="fv-table-wrap">
                      <table className="fv-table fv-num">
                        <thead>
                          <tr>
                            <th>频段</th>
                            <th>范围 ({freqUnit})</th>
                            <th>实测指标</th>
                            <th>最差/极值频点</th>
                            <th>目标</th>
                            <th>余量</th>
                            <th>状态</th>
                          </tr>
                        </thead>
                        <tbody>
                          {meas.passbands.map(b => (
                            <tr key={b.band_id}>
                              <td>通带 {b.band_id}</td>
                              <td>
                                {formatFreq(b.f_start_hz, freqUnit, 2)} ~ {formatFreq(b.f_end_hz, freqUnit, 2)}
                              </td>
                              <td>
                                纹波 {formatDb(b.ripple_db, 4)} · 增益 [{b.gain_min_db?.toFixed(3)}, {b.gain_max_db?.toFixed(3)}] dB
                              </td>
                              <td>{formatFreq(b.gain_min_freq_hz, freqUnit, 3)}</td>
                              <td>{b.ripple_target_db !== null && b.ripple_target_db !== undefined ? `≤ ${b.ripple_target_db} dB` : '未设置'}</td>
                              <td className={(b.ripple_margin_db ?? 0) < 0 ? 'fv-neg' : 'fv-pos'}>
                                {formatMargin(b.ripple_margin_db, 4)}
                              </td>
                              <td>
                                <span className={'fv-dot-status ' + (VERDICT_CLASS[b.status] || 'is-unset')}>
                                  {b.status === 'pass' ? '通过' : b.status === 'fail' ? '未通过' : '未设置'}
                                </span>
                              </td>
                            </tr>
                          ))}
                          {meas.stopbands.map(b => (
                            <tr key={b.band_id}>
                              <td>阻带 {b.band_id}</td>
                              <td>
                                {formatFreq(b.f_start_hz, freqUnit, 2)} ~ {formatFreq(b.f_end_hz, freqUnit, 2)}
                              </td>
                              <td>
                                衰减 {formatDb(b.attenuation_db, 2)} (最高 {formatDb(b.max_gain_db, 2)})
                              </td>
                              <td>{formatFreq(b.worst_freq_hz, freqUnit, 3)}</td>
                              <td>{b.attenuation_target_db !== null && b.attenuation_target_db !== undefined ? `≥ ${b.attenuation_target_db} dB` : '未设置'}</td>
                              <td className={(b.attenuation_margin_db ?? 0) < 0 ? 'fv-neg' : 'fv-pos'}>
                                {formatMargin(b.attenuation_margin_db, 2)}
                              </td>
                              <td>
                                <span className={'fv-dot-status ' + (VERDICT_CLASS[b.status] || 'is-unset')}>
                                  {b.status === 'pass' ? '通过' : b.status === 'fail' ? '未通过' : '未设置'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Markers & Delta table */}
                  <div className="fv-mark-section">
                    <div className="fv-mark-bar">
                      <strong>游标点</strong>
                      <div className="fv-mark-add">
                        <input
                          type="number"
                          step="any"
                          className="fv-num"
                          placeholder={normalizedAxis ? '精确频点 (×π)' : `精确频点 (${freqUnit})`}
                          value={markInput}
                          onChange={e => setMarkInput(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') submitExactMark()
                          }}
                        />
                        <button type="button" className="fv-mini-btn text" onClick={submitExactMark}>
                          <Plus size={13} />
                          添加游标
                        </button>
                        {markers.length > 0 && (
                          <button type="button" className="fv-mini-btn text" onClick={onClearMarkers}>
                            清空
                          </button>
                        )}
                      </div>
                      <div className="fv-delta-readout fv-num">
                        {rowA?.ev && rowB?.ev ? (
                          <>
                            Δ({rowB.mk.label} − {rowA.mk.label}): Δf ={' '}
                            {normalizedAxis || rowA.mk.freqHz === null || rowB.mk.freqHz === null
                              ? `${(rowB.mk.freqNorm - rowA.mk.freqNorm) >= 0 ? '+' : ''}${(rowB.mk.freqNorm - rowA.mk.freqNorm).toFixed(5)} ×π`
                              : `${(rowB.mk.freqHz - rowA.mk.freqHz) >= 0 ? '+' : ''}${((rowB.mk.freqHz - rowA.mk.freqHz) / FREQ_UNIT_SCALE[freqUnit]).toFixed(4)} ${freqUnit}`}
                            {' · '}Δ|H| = {(rowB.ev.magDb - rowA.ev.magDb) >= 0 ? '+' : ''}
                            {(rowB.ev.magDb - rowA.ev.magDb).toFixed(4)} dB
                            {rowA.ev.gdSamples !== null && rowB.ev.gdSamples !== null && (
                              <>
                                {' · '}Δτg = {(rowB.ev.gdSamples - rowA.ev.gdSamples) >= 0 ? '+' : ''}
                                {(rowB.ev.gdSamples - rowA.ev.gdSamples).toFixed(4)} samp
                              </>
                            )}
                          </>
                        ) : (
                          <span>双击曲线或输入频点添加游标，选 A/B 两点显示 Δf 与 Δy</span>
                        )}
                      </div>
                    </div>

                    {markerRows.length > 0 && (
                      <div className="fv-table-wrap">
                        <table className="fv-table fv-num">
                          <thead>
                            <tr>
                              <th>游标</th>
                              <th>频率 ({freqUnit})</th>
                              <th>归一化 (×π)</th>
                              <th>|H(f)| (dB)</th>
                              <th>∠H(f) (°)</th>
                              <th>τg (samples / ns)</th>
                              <th>读数来源</th>
                              <th>Δ 参考</th>
                              <th>删除</th>
                            </tr>
                          </thead>
                          <tbody>
                            {markerRows.map(({ mk, ev }) => (
                              <tr key={mk.id}>
                                <td><strong>{mk.label}</strong></td>
                                <td>{formatFreq(mk.freqHz, freqUnit, 4)}</td>
                                <td>{mk.freqNorm.toFixed(5)}</td>
                                <td>{ev ? ev.magDb.toFixed(4) : '—'}</td>
                                <td>{ev ? ev.phaseWrappedDeg.toFixed(2) : '—'}</td>
                                <td>
                                  {ev?.gdSamples !== null && ev?.gdSamples !== undefined
                                    ? `${ev.gdSamples.toFixed(4)} / ${ev.gdNs !== null ? ev.gdNs.toFixed(2) + ' ns' : '—'}`
                                    : '零点无定义'}
                                </td>
                                <td>{mk.source}</td>
                                <td>
                                  <button
                                    type="button"
                                    className={'fv-ref-btn' + (deltaA === mk.id ? ' active' : '')}
                                    onClick={() => onSelectDelta('A', mk.id)}
                                  >
                                    A
                                  </button>
                                  <button
                                    type="button"
                                    className={'fv-ref-btn' + (deltaB === mk.id ? ' active' : '')}
                                    onClick={() => onSelectDelta('B', mk.id)}
                                  >
                                    B
                                  </button>
                                </td>
                                <td>
                                  <button type="button" className="fv-mini-btn danger" onClick={() => onDeleteMarker(mk.id)}>
                                    <Trash2 size={13} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: Scheme Comparison */}
          {tab === 'compare' && (
            <div className="fv-dock-grid">
              <div className="fv-compare-bar">
                <span>当前方案 + 最多 3 条固定参考（固定方案不随草稿修改而改变）</span>
                {pinned.length > 0 && currentRecord && (
                  <button type="button" className="fv-mini-btn text" disabled={remeasureBusy} onClick={onRemeasurePinned}>
                    <RefreshCw size={13} className={remeasureBusy ? 'fv-spin' : ''} />
                    按当前目标复测固定方案
                  </button>
                )}
              </div>
              <div className="fv-table-wrap">
                <table className="fv-table fv-num">
                  <thead>
                    <tr>
                      <th>方案</th>
                      <th>结构 / 阶数</th>
                      <th>Fs</th>
                      <th>通带纹波</th>
                      <th>最小阻带衰减</th>
                      <th>群时延均值</th>
                      <th>原目标判定</th>
                      <th>当前目标判定</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentRecord && (
                      <tr className="is-current-row">
                        <td>
                          <span className="fv-dot" style={{ background: '#191a18' }} />
                          <strong>{currentRecord.name}</strong> <small>(当前)</small>
                        </td>
                        <td>
                          {currentRecord.filter.structure.toUpperCase()} ·{' '}
                          {currentRecord.filter.structure === 'fir'
                            ? `L=${currentRecord.filter.taps}`
                            : `N=${currentRecord.filter.order}`}
                        </td>
                        <td>{formatFreq(currentRecord.filter.fs_hz, freqUnit, 2)}</td>
                        <td>{formatDb(currentRecord.measurement.summary.worst_passband_ripple_db, 4)}</td>
                        <td>{formatDb(currentRecord.measurement.summary.min_stopband_attenuation_db, 2)}</td>
                        <td>
                          {currentRecord.measurement.group_delay.mean_samples !== null
                            ? `${currentRecord.measurement.group_delay.mean_samples.toFixed(2)} samp`
                            : '—'}
                        </td>
                        <td>
                          <span className={'fv-dot-status ' + (VERDICT_CLASS[currentRecord.measurement.verdict] || '')}>
                            {currentRecord.measurement.verdict_label}
                          </span>
                        </td>
                        <td>同原目标</td>
                        <td>—</td>
                      </tr>
                    )}
                    {pinned.map(p => (
                      <tr key={p.id}>
                        <td>
                          <span className="fv-dot" style={{ background: p.color }} />
                          {editingPinId === p.id ? (
                            <input
                              autoFocus
                              className="fv-rename-in"
                              value={editingPinName}
                              onChange={e => setEditingPinName(e.target.value)}
                              onBlur={() => {
                                if (editingPinName.trim()) onRenamePinned(p.id, editingPinName.trim())
                                setEditingPinId('')
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  if (editingPinName.trim()) onRenamePinned(p.id, editingPinName.trim())
                                  setEditingPinId('')
                                }
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              className="fv-link-name"
                              title="点击重命名"
                              onClick={() => {
                                setEditingPinId(p.id)
                                setEditingPinName(p.name)
                              }}
                            >
                              {p.name}
                            </button>
                          )}
                        </td>
                        <td>
                          {p.record.filter.structure.toUpperCase()} ·{' '}
                          {p.record.filter.structure === 'fir' ? `L=${p.record.filter.taps}` : `N=${p.record.filter.order}`}
                        </td>
                        <td>{formatFreq(p.record.filter.fs_hz, freqUnit, 2)}</td>
                        <td>{formatDb(p.record.measurement.summary.worst_passband_ripple_db, 4)}</td>
                        <td>{formatDb(p.record.measurement.summary.min_stopband_attenuation_db, 2)}</td>
                        <td>
                          {p.record.measurement.group_delay.mean_samples !== null
                            ? `${p.record.measurement.group_delay.mean_samples.toFixed(2)} samp`
                            : '—'}
                        </td>
                        <td>
                          <span className={'fv-dot-status ' + (VERDICT_CLASS[p.record.measurement.verdict] || '')}>
                            {p.record.measurement.verdict_label}
                          </span>
                        </td>
                        <td>
                          {p.remeasured ? (
                            <span className={'fv-dot-status ' + (VERDICT_CLASS[p.remeasured.verdict] || '')}>
                              {p.remeasured.verdict_label}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="fv-act-cell">
                          <button type="button" className="fv-mini-btn" title={p.visible ? '隐藏曲线' : '显示曲线'} onClick={() => onTogglePinnedVisible(p.id)}>
                            {p.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                          </button>
                          <button type="button" className="fv-mini-btn danger" title="移除" onClick={() => onRemovePinned(p.id)}>
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: Coefficients */}
          {tab === 'coeffs' && (
            <div className="fv-dock-grid">
              {!flt ? (
                <div className="fv-empty-note">暂无系数，请先设计或导入滤波器。</div>
              ) : (
                <>
                  <div className="fv-compare-bar">
                    <span className="fv-num">
                      {flt.structure === 'fir'
                        ? `FIR 双精度浮点系数 · 共 ${flt.taps} 抽头 (按 z⁻ᵏ 升序) · ${flt.coefficient_type === 'complex' ? '复系数 (Re/Im)' : '实系数'}`
                        : `IIR SOS 双精度系数 · ${flt.sos_sections} 节 (有效总阶数 N=${flt.order}) · 总增益 ${flt.gain_real}${flt.gain_imag ? ` + ${flt.gain_imag}j` : ''}`}
                    </span>
                    <div className="fv-btn-group">
                      <button type="button" className="fv-mini-btn text" onClick={copyCoeffsText}>
                        <Copy size={13} />
                        复制系数
                      </button>
                      <button type="button" className="fv-mini-btn text" onClick={() => onExport('csv')}>
                        <Download size={13} />
                        导出 CSV
                      </button>
                      <button type="button" className="fv-mini-btn text" onClick={() => onExport('json')}>
                        <Download size={13} />
                        导出 JSON
                      </button>
                    </div>
                  </div>
                  <div className="fv-table-wrap">
                    {flt.structure === 'fir' ? (
                      <table className="fv-table fv-num">
                        <thead>
                          <tr>
                            <th>抽头 k (z⁻ᵏ)</th>
                            <th>实部 Re(b[k])</th>
                            <th>虚部 Im(b[k])</th>
                          </tr>
                        </thead>
                        <tbody>
                          {flt.b_real.map((re, i) => (
                            <tr key={i}>
                              <td>{i}</td>
                              <td>{re.toPrecision(12)}</td>
                              <td>{(flt.b_imag[i] ?? 0).toPrecision(12)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <table className="fv-table fv-num">
                        <thead>
                          <tr>
                            <th>节序</th>
                            <th>b0</th>
                            <th>b1</th>
                            <th>b2</th>
                            <th>a0</th>
                            <th>a1</th>
                            <th>a2</th>
                          </tr>
                        </thead>
                        <tbody>
                          {flt.sections.map(s => (
                            <tr key={s.section}>
                              <td>S{s.section}</td>
                              <td>{s.b0_re.toPrecision(8)}{s.b0_im ? ` ${s.b0_im >= 0 ? '+' : ''}${s.b0_im.toPrecision(6)}j` : ''}</td>
                              <td>{s.b1_re.toPrecision(8)}{s.b1_im ? ` ${s.b1_im >= 0 ? '+' : ''}${s.b1_im.toPrecision(6)}j` : ''}</td>
                              <td>{s.b2_re.toPrecision(8)}{s.b2_im ? ` ${s.b2_im >= 0 ? '+' : ''}${s.b2_im.toPrecision(6)}j` : ''}</td>
                              <td>{s.a0_re.toPrecision(8)}</td>
                              <td>{s.a1_re.toPrecision(8)}{s.a1_im ? ` ${s.a1_im >= 0 ? '+' : ''}${s.a1_im.toPrecision(6)}j` : ''}</td>
                              <td>{s.a2_re.toPrecision(8)}{s.a2_im ? ` ${s.a2_im >= 0 ? '+' : ''}${s.a2_im.toPrecision(6)}j` : ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 4: Calculation Info & Swept-Sine */}
          {tab === 'info' && (
            <div className="fv-dock-grid">
              {!currentRecord ? (
                <div className="fv-empty-note">暂无计算信息。</div>
              ) : (
                <>
                  <div className="fv-info-cards fv-num">
                    <div>
                      <small>Design ID (不可变快照)</small>
                      <strong>{currentRecord.design_id}</strong>
                    </div>
                    <div>
                      <small>相位属性</small>
                      <strong>{currentRecord.measurement.structure_info.phase_property}</strong>
                    </div>
                    <div>
                      <small>独立验收网格</small>
                      <strong>
                        半轴 {currentRecord.measurement.grid.half_axis_points} 点 + 带边 + 局部加密
                        {currentRecord.measurement.grid.two_sided ? ' (双边)' : ' (单边)'}
                      </strong>
                    </div>
                    <div>
                      <small>引擎版本</small>
                      <strong>
                        {currentRecord.engine?.engine_version} · NumPy {currentRecord.engine?.numpy_version} · SciPy{' '}
                        {currentRecord.engine?.scipy_version}
                      </strong>
                    </div>
                  </div>

                  {/* Swept-sine verification block */}
                  <div className="fv-swept-box">
                    <div className="fv-compare-bar">
                      <strong>
                        <Activity size={14} /> 浮点时域稳态扫频核验（复单音激励，独立于理论 freqz）
                      </strong>
                      <button type="button" className="fv-mini-btn text" disabled={sweptBusy} onClick={onRunSweptSine}>
                        <RefreshCw size={13} className={sweptBusy ? 'fv-spin' : ''} />
                        {swept ? '重新扫频核验' : '执行扫频核验'}
                      </button>
                    </div>
                    {swept ? (
                      <div className="fv-swept-summary fv-num">
                        <span>
                          状态：<strong>{swept.all_converged ? '全部稳态收敛' : swept.status}</strong>
                        </span>
                        <span>最大复误差：{swept.summary.max_complex_error?.toExponential(2) ?? '—'}</span>
                        <span>最大幅度误差：{swept.summary.max_mag_error_db?.toExponential(2) ?? '—'} dB</span>
                        <span>稳定判据：{swept.stability_criterion}</span>
                        <span>收敛判据：{swept.convergence_criterion}</span>
                        {swept.warning && <div className="fv-inline-warn">{swept.warning}</div>}
                      </div>
                    ) : (
                      <p className="fv-sub">点击「执行扫频核验」用复单音时域输出校核理论频响，结果点将同步叠加到幅频图。</p>
                    )}
                  </div>

                  {/* Mode B search record */}
                  {currentRecord.search_record && (
                    <div className="fv-search-box fv-num">
                      <div className="fv-section-head">
                        <span>Mode B 自动定阶搜索记录</span>
                        <span>
                          {currentRecord.search_record.minimality_confirmed === false
                            ? '最小性未确认（存在跳过的未收敛候选）'
                            : '首个达标候选已独立复验'}
                        </span>
                      </div>
                      <p className="fv-sub">{String(currentRecord.search_record.scope_statement ?? '')}</p>
                      <div className="fv-search-meta">
                        {currentRecord.search_record.weight_rule !== undefined && (
                          <span>权重规则：{String(currentRecord.search_record.weight_rule)}</span>
                        )}
                        {currentRecord.search_record.w_stop_over_w_pass !== undefined && (
                          <span>实际 Wstop/Wpass：{Number(currentRecord.search_record.w_stop_over_w_pass).toFixed(4)}</span>
                        )}
                        {currentRecord.search_record.evaluated_count !== undefined && (
                          <span>评估候选数：{String(currentRecord.search_record.evaluated_count)}</span>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
