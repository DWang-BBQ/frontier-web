import { ArrowRightLeft, ChevronLeft, Play, Square, Sparkles, X } from 'lucide-react'
import {
  convertUnitValue,
  FVTOOL_PRESETS,
  type CapabilitiesResponse,
  type CoefficientType,
  type ComplexBandMode,
  type DesignMode,
  type DesignRecord,
  type FilterMethod,
  type FixedOrderStrategy,
  type FreqUnit,
  type FvtoolDraft,
  type ResponseType,
  type Structure,
  type WindowName,
} from './types'

interface ParamPanelProps {
  draft: FvtoolDraft
  onChange: (patch: Partial<FvtoolDraft>) => void
  onChangeEdge: (key: keyof FvtoolDraft['edges'], value: string) => void
  onApplyPreset: (presetId: string) => void
  onCopyBToA: () => void
  capabilities: CapabilitiesResponse | null
  currentRecord: DesignRecord | null
  busy: boolean
  online: boolean
  errorField?: string
  errorMessage?: string
  onDesign: () => void
  onCancel: () => void
  onCollapse: () => void
  drawerMode?: boolean
}

const EDGE_FIELDS: Record<ResponseType, Array<{ key: keyof FvtoolDraft['edges']; label: string; short: string }>> = {
  lowpass: [
    { key: 'fpass', label: '通带截止频率', short: 'Fpass' },
    { key: 'fstop', label: '阻带起始频率', short: 'Fstop' },
  ],
  highpass: [
    { key: 'fstop', label: '阻带截止频率', short: 'Fstop' },
    { key: 'fpass', label: '通带起始频率', short: 'Fpass' },
  ],
  bandpass: [
    { key: 'fstop1', label: '下阻带截止', short: 'Fstop1' },
    { key: 'fpass1', label: '下通带边缘', short: 'Fpass1' },
    { key: 'fpass2', label: '上通带边缘', short: 'Fpass2' },
    { key: 'fstop2', label: '上阻带起始', short: 'Fstop2' },
  ],
  bandstop: [
    { key: 'fpass1', label: '下通带截止', short: 'Fpass1' },
    { key: 'fstop1', label: '下阻带边缘', short: 'Fstop1' },
    { key: 'fstop2', label: '上阻带边缘', short: 'Fstop2' },
    { key: 'fpass2', label: '上通带起始', short: 'Fpass2' },
  ],
}

const METHOD_SHORT_LABEL: Partial<Record<FilterMethod, string>> = {
  equiripple: '等纹波 (Remez)',
  least_squares: '最小二乘 (FIRLS)',
  window: '窗函数法',
  complex_ls: '复最小二乘',
  butterworth: 'Butterworth',
  cheby1: 'Chebyshev I',
  cheby2: 'Chebyshev II',
  elliptic: 'Elliptic',
}

export function ParamPanel(props: ParamPanelProps) {
  const {
    draft,
    onChange,
    onChangeEdge,
    onApplyPreset,
    onCopyBToA,
    capabilities,
    currentRecord,
    busy,
    online,
    errorField,
    errorMessage,
    onDesign,
    onCancel,
    onCollapse,
    drawerMode = false,
  } = props

  const methods = capabilities?.methods ?? []
  const activeMethod = methods.find(m => m.id === draft.method)
  const edgesList = EDGE_FIELDS[draft.response]

  function switchUnit(nextUnit: FreqUnit) {
    if (nextUnit === draft.fsUnit) return
    onChange({
      fsUnit: nextUnit,
      fsValue: convertUnitValue(draft.fsValue, draft.fsUnit, nextUnit),
      shiftValue: convertUnitValue(draft.shiftValue, draft.fsUnit, nextUnit),
      edges: {
        fpass: convertUnitValue(draft.edges.fpass, draft.fsUnit, nextUnit),
        fstop: convertUnitValue(draft.edges.fstop, draft.fsUnit, nextUnit),
        fstop1: convertUnitValue(draft.edges.fstop1, draft.fsUnit, nextUnit),
        fpass1: convertUnitValue(draft.edges.fpass1, draft.fsUnit, nextUnit),
        fpass2: convertUnitValue(draft.edges.fpass2, draft.fsUnit, nextUnit),
        fstop2: convertUnitValue(draft.edges.fstop2, draft.fsUnit, nextUnit),
      },
    })
  }

  function switchStructure(nextStructure: Structure) {
    if (nextStructure === draft.structure) return
    const nextMethod: FilterMethod =
      nextStructure === 'fir'
        ? draft.coefficientType === 'complex'
          ? 'equiripple'
          : 'equiripple'
        : 'elliptic'
    onChange({
      structure: nextStructure,
      method: nextMethod,
      criticalFreqsOverride: null,
    })
  }

  function switchCoeffType(nextType: CoefficientType) {
    if (nextType === draft.coefficientType) return
    const nextMethod = nextType === 'real' && draft.method === 'complex_ls' ? 'least_squares' : draft.method
    onChange({ coefficientType: nextType, method: nextMethod })
  }

  // Transition width preview
  const twPreview: string[] = []
  const num = (k: keyof FvtoolDraft['edges']) => Number(draft.edges[k])
  if (draft.response === 'lowpass' && Number.isFinite(num('fstop') - num('fpass'))) {
    twPreview.push(`Δf = ${(num('fstop') - num('fpass')).toFixed(2)} ${draft.fsUnit}`)
  } else if (draft.response === 'highpass' && Number.isFinite(num('fpass') - num('fstop'))) {
    twPreview.push(`Δf = ${(num('fpass') - num('fstop')).toFixed(2)} ${draft.fsUnit}`)
  } else if (draft.response === 'bandpass') {
    twPreview.push(`下过渡 ${(num('fpass1') - num('fstop1')).toFixed(2)}`, `上过渡 ${(num('fstop2') - num('fpass2')).toFixed(2)} ${draft.fsUnit}`)
  } else if (draft.response === 'bandstop') {
    twPreview.push(`下过渡 ${(num('fstop1') - num('fpass1')).toFixed(2)}`, `上过渡 ${(num('fpass2') - num('fstop2')).toFixed(2)} ${draft.fsUnit}`)
  }

  // Complex shifted preview
  const isComplexAbsBp = draft.coefficientType === 'complex' && draft.response === 'bandpass' && draft.complexBandMode === 'absolute_bandpass'
  const showShiftInput = draft.coefficientType === 'complex' && !isComplexAbsBp

  // Role labels for Apass / Astop
  const apassIsDesign =
    draft.mode === 'B' ||
    (draft.mode === 'A' && draft.fixedOrderStrategy === 'constrain_apass') ||
    (draft.mode === 'A' &&
      draft.fixedOrderStrategy === 'manual' &&
      draft.structure === 'iir' &&
      (draft.method === 'cheby1' || draft.method === 'elliptic' || draft.method === 'butterworth'))
  const astopIsDesign =
    draft.mode === 'B' ||
    (draft.mode === 'A' && draft.fixedOrderStrategy === 'constrain_astop') ||
    (draft.mode === 'A' &&
      draft.fixedOrderStrategy === 'manual' &&
      draft.structure === 'iir' &&
      (draft.method === 'cheby2' || draft.method === 'elliptic'))

  // Mathematical delay hint only for real symmetric FIR in Mode A
  const tapsInt = Number(draft.taps)
  const fsHz = Number(draft.fsValue) * ({ Hz: 1, kHz: 1e3, MHz: 1e6, GHz: 1e9 }[draft.fsUnit])
  const showFirDelayHint =
    draft.mode === 'A' &&
    draft.structure === 'fir' &&
    draft.coefficientType === 'real' &&
    Number.isInteger(tapsInt) &&
    tapsInt >= 3 &&
    Number.isFinite(fsHz) &&
    fsHz > 0

  const canCopyBToA =
    currentRecord !== null &&
    currentRecord.resolved_params?.mode === 'B' &&
    draft.mode === 'B'

  function applyEstimatedWeight() {
    const ap = Number(draft.apassDb)
    const asDb = Number(draft.astopDb)
    if (!Number.isFinite(ap) || ap <= 0 || !Number.isFinite(asDb) || asDb <= 0) return
    const k = 10 ** (ap / 20)
    const dp = (k - 1) / (k + 1)
    const ds = 10 ** (-asDb / 20)
    const ratio = dp / ds
    const val = draft.method === 'equiripple' ? ratio : ratio * ratio
    onChange({ wStopOverWPass: Number(val.toPrecision(6)).toString() })
  }

  function applyEstimatedKaiserBeta() {
    const a = Number(draft.astopDb)
    if (!Number.isFinite(a) || a <= 0) return
    const beta = a > 50 ? 0.1102 * (a - 8.7) : a >= 21 ? 0.5842 * (a - 21) ** 0.4 + 0.07886 * (a - 21) : 0
    onChange({ kaiserBeta: Number(beta.toFixed(4)).toString() })
  }

  return (
    <form
      className={'fv-params' + (drawerMode ? ' is-drawer' : '')}
      aria-label="滤波器设计参数"
      onSubmit={e => {
        e.preventDefault()
        if (online && !busy) onDesign()
      }}
    >
      <div className="fv-params-head">
        <div className="fv-params-title">
          <strong>设计参数</strong>
          <select
            aria-label="快捷样例预设"
            className="fv-preset-select"
            value=""
            onChange={e => {
              if (e.target.value) onApplyPreset(e.target.value)
            }}
          >
            <option value="">快捷样例…</option>
            {FVTOOL_PRESETS.map(p => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="fv-mini-btn" aria-label={drawerMode ? '关闭参数抽屉' : '折叠参数面板'} onClick={onCollapse}>
          {drawerMode ? <X size={15} /> : <ChevronLeft size={15} />}
        </button>
      </div>

      <div className="fv-params-body">
        {/* Group 1: Mode & Architecture */}
        <div className="fv-group">
          <div className="fv-seg" role="group" aria-label="设计模式">
            {(['A', 'B'] as DesignMode[]).map(m => (
              <button
                key={m}
                type="button"
                aria-pressed={draft.mode === m}
                onClick={() => onChange({ mode: m, criticalFreqsOverride: null })}
              >
                {m === 'A' ? (draft.structure === 'fir' ? 'A · 固定抽头' : 'A · 固定阶数') : 'B · 自动定阶'}
              </button>
            ))}
          </div>

          {canCopyBToA && (
            <button type="button" className="fv-copy-b-btn" onClick={onCopyBToA}>
              <ArrowRightLeft size={13} />
              复制当前 B 模式结果到 A 模式微调
            </button>
          )}

          <div className="fv-grid-2">
            <div className="fv-field">
              <label>结构</label>
              <div className="fv-seg compact">
                {(['fir', 'iir'] as Structure[]).map(s => (
                  <button key={s} type="button" aria-pressed={draft.structure === s} onClick={() => switchStructure(s)}>
                    {s.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="fv-field">
              <label>系数</label>
              <div className="fv-seg compact">
                {(['real', 'complex'] as CoefficientType[]).map(c => (
                  <button key={c} type="button" aria-pressed={draft.coefficientType === c} onClick={() => switchCoeffType(c)}>
                    {c === 'real' ? 'Real' : 'Complex'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="fv-grid-2">
            <div className="fv-field">
              <label htmlFor="fv-resp">响应类型</label>
              <select
                id="fv-resp"
                value={draft.response}
                onChange={e => onChange({ response: e.target.value as ResponseType, criticalFreqsOverride: null })}
              >
                <option value="lowpass">低通 Lowpass</option>
                <option value="highpass">高通 Highpass</option>
                <option value="bandpass">带通 Bandpass</option>
                <option value="bandstop">带阻 Bandstop</option>
              </select>
            </div>
            <div className={'fv-field' + (errorField === 'method' ? ' has-error' : '')}>
              <label htmlFor="fv-method">设计算法</label>
              <select
                id="fv-method"
                title={activeMethod?.label}
                value={draft.method}
                onChange={e => onChange({ method: e.target.value as FilterMethod, criticalFreqsOverride: null })}
              >
                {methods.length > 0 ? (
                  methods.map(m => (
                    <option key={m.id} value={m.id} disabled={!m.enabled}>
                      {METHOD_SHORT_LABEL[m.id] ?? m.label}
                      {!m.enabled ? ' (不可用)' : ''}
                    </option>
                  ))
                ) : draft.structure === 'fir' ? (
                  <>
                    <option value="equiripple">等纹波 (Remez)</option>
                    <option value="least_squares">最小二乘 (FIRLS)</option>
                    <option value="window">窗函数法</option>
                    {draft.coefficientType === 'complex' && <option value="complex_ls">复数最小二乘</option>}
                  </>
                ) : (
                  <>
                    <option value="butterworth">Butterworth</option>
                    <option value="cheby1">Chebyshev I</option>
                    <option value="cheby2">Chebyshev II</option>
                    <option value="elliptic">Elliptic</option>
                  </>
                )}
              </select>
            </div>
          </div>

          {activeMethod?.parity === 'odd' && activeMethod.parity_reason && (
            <div className="fv-hint-box">{activeMethod.parity_reason}</div>
          )}
          {activeMethod?.order_parity === 'even' && activeMethod.order_parity_reason && (
            <div className="fv-hint-box">{activeMethod.order_parity_reason}</div>
          )}
        </div>

        {/* Group 2: Sampling Rate & Order */}
        <div className="fv-group">
          <div className="fv-group-head">
            <span>采样与阶数</span>
            {Number.isFinite(Number(draft.fsValue)) && Number(draft.fsValue) > 0 && (
              <span className="fv-tw-badge fv-num">Fs/2 = {(Number(draft.fsValue) / 2).toFixed(2)} {draft.fsUnit}</span>
            )}
          </div>
          <div className={'fv-field' + (errorField === 'fs_hz' ? ' has-error' : '')}>
            <label htmlFor="fv-fs">采样率 Fs</label>
            <div className="fv-input-unit">
              <input
                id="fv-fs"
                type="number"
                step="any"
                className="fv-num"
                value={draft.fsValue}
                onChange={e => onChange({ fsValue: e.target.value })}
              />
              <select aria-label="频率显示单位" value={draft.fsUnit} onChange={e => switchUnit(e.target.value as FreqUnit)}>
                {(['Hz', 'kHz', 'MHz', 'GHz'] as FreqUnit[]).map(u => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {draft.mode === 'A' && draft.structure === 'fir' && (
            <div className={'fv-field' + (errorField === 'taps' ? ' has-error' : '')}>
              <label htmlFor="fv-taps">
                抽头数 L <span className="fv-tag design">设计输入</span>
              </label>
              <div className="fv-inline-meta">
                <input
                  id="fv-taps"
                  type="number"
                  min={3}
                  step={activeMethod?.parity === 'odd' ? 2 : 1}
                  className="fv-num"
                  value={draft.taps}
                  onChange={e => onChange({ taps: e.target.value })}
                />
                <span className="fv-num fv-muted-chip">N = {Number.isInteger(tapsInt) ? Math.max(0, tapsInt - 1) : '—'}</span>
              </div>
              {showFirDelayHint && (
                <small className="fv-sub fv-num">
                  名义群时延 {((tapsInt - 1) / 2).toFixed(1)} samp ≈ {((((tapsInt - 1) / 2) * 1e9) / fsHz).toFixed(2)} ns
                </small>
              )}
            </div>
          )}

          {draft.mode === 'A' && draft.structure === 'iir' && (
            <div className={'fv-field' + (errorField === 'total_order' ? ' has-error' : '')}>
              <label htmlFor="fv-order">
                IIR 总阶数 N <span className="fv-tag design">设计输入</span>
              </label>
              <div className="fv-inline-meta">
                <input
                  id="fv-order"
                  type="number"
                  min={activeMethod?.min_total_order ?? 1}
                  step={activeMethod?.order_parity === 'even' ? 2 : 1}
                  className="fv-num"
                  value={draft.totalOrder}
                  onChange={e => onChange({ totalOrder: e.target.value, criticalFreqsOverride: null })}
                />
                {activeMethod?.order_parity === 'even' && (
                  <span className="fv-num fv-muted-chip">原型 {Math.floor(Number(draft.totalOrder) / 2) || '—'} 阶</span>
                )}
              </div>
              {draft.criticalFreqsOverride && draft.criticalFreqsOverride.length > 0 && (
                <small className="fv-sub">已携带 B 模式临界频率（改阶数或边缘后重新求解）。</small>
              )}
            </div>
          )}

          {draft.mode === 'A' && (
            <div className="fv-field">
              <label>固定阶数优化目标</label>
              <div className="fv-seg compact" role="group" aria-label="固定阶数优化目标">
                {(
                  [
                    ['constrain_astop', '保阻带 Ast'],
                    ['constrain_apass', '保通带 Ap'],
                    ['manual', '手动权重'],
                  ] as Array<[FixedOrderStrategy, string]>
                ).map(([strat, label]) => (
                  <button
                    key={strat}
                    type="button"
                    aria-pressed={draft.fixedOrderStrategy === strat}
                    onClick={() => onChange({ fixedOrderStrategy: strat, criticalFreqsOverride: null })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <small className="fv-sub">
                {draft.fixedOrderStrategy === 'constrain_astop'
                  ? '固定阶数下通过放宽通带纹波/滚降来满足 Astop (N,Fp,Fst,Ast)。'
                  : draft.fixedOrderStrategy === 'constrain_apass'
                    ? '固定阶数下保证通带纹波 Apass，阻带取当前阶数最优 (N,Fp,Fst,Ap)。'
                    : '手填权重比或窗参数，Apass/Astop 仅作验收判定。'}
              </small>
            </div>
          )}
        </div>

        {/* Complex band semantics */}
        {draft.coefficientType === 'complex' && (
          <div className="fv-group">
            <div className="fv-group-head">复系数频带</div>
            {draft.response === 'bandpass' && (
              <div className="fv-seg compact">
                <button
                  type="button"
                  aria-pressed={draft.complexBandMode === 'absolute_bandpass'}
                  onClick={() => onChange({ complexBandMode: 'absolute_bandpass' as ComplexBandMode })}
                >
                  单复带通绝对边缘
                </button>
                <button
                  type="button"
                  aria-pressed={draft.complexBandMode === 'prototype_shift'}
                  onClick={() => onChange({ complexBandMode: 'prototype_shift' as ComplexBandMode })}
                >
                  原型 + 频移 f₀
                </button>
              </div>
            )}
            {showShiftInput && (
              <div className={'fv-field' + (errorField === 'shift_hz' ? ' has-error' : '')}>
                <label htmlFor="fv-shift">中心频移 f₀ ({draft.fsUnit})</label>
                <input
                  id="fv-shift"
                  type="number"
                  step="any"
                  className="fv-num"
                  value={draft.shiftValue}
                  onChange={e => onChange({ shiftValue: e.target.value })}
                />
                <small className="fv-sub">原型边缘相对 f₀ 填写，跨奈奎斯特自动折回显示。</small>
              </div>
            )}
            {isComplexAbsBp && (
              <small className="fv-sub">有符号绝对四边缘（无负频镜像通带）；左右过渡带不等请选复数最小二乘。</small>
            )}
          </div>
        )}

        {/* Group 3: Frequency Edges */}
        <div className="fv-group">
          <div className="fv-group-head">
            <span>频带边缘 ({draft.fsUnit})</span>
            {twPreview.length > 0 && <span className="fv-tw-badge fv-num">{twPreview.join(' · ')}</span>}
          </div>
          <div className="fv-grid-2">
            {edgesList.map(edge => (
              <div key={edge.key} className={'fv-field' + (errorField === `edges_hz.${edge.key}` ? ' has-error' : '')}>
                <label htmlFor={`fv-edge-${edge.key}`}>
                  {edge.short} <small>{edge.label}</small>
                </label>
                <input
                  id={`fv-edge-${edge.key}`}
                  type="number"
                  step="any"
                  className="fv-num"
                  value={draft.edges[edge.key]}
                  onChange={e => onChangeEdge(edge.key, e.target.value)}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Method-specific options */}
        {((draft.structure === 'fir' &&
          draft.mode === 'A' &&
          draft.fixedOrderStrategy === 'manual' &&
          ['equiripple', 'least_squares', 'complex_ls'].includes(draft.method)) ||
          (draft.structure === 'fir' && draft.method === 'window') ||
          (draft.structure === 'fir' && draft.method === 'complex_ls')) && (
          <div className="fv-group">
            <div className="fv-group-head">算法参数</div>
            {draft.structure === 'fir' &&
              draft.mode === 'A' &&
              draft.fixedOrderStrategy === 'manual' &&
              ['equiripple', 'least_squares', 'complex_ls'].includes(draft.method) && (
                <div className={'fv-field' + (errorField === 'algorithm_options.w_stop_over_w_pass' ? ' has-error' : '')}>
                  <div className="fv-label-row">
                    <label htmlFor="fv-weight">
                      权重比 Wstop / Wpass <span className="fv-tag design">设计输入</span>
                    </label>
                    <button type="button" className="fv-inline-act" onClick={applyEstimatedWeight}>
                      按指标估算
                    </button>
                  </div>
                  <input
                    id="fv-weight"
                    type="number"
                    step="any"
                    min="0"
                    className="fv-num"
                    value={draft.wStopOverWPass}
                    onChange={e => onChange({ wStopOverWPass: e.target.value })}
                  />
                </div>
              )}

            {draft.structure === 'fir' && draft.method === 'window' && (
              <>
                <div className="fv-field">
                  <label htmlFor="fv-win">窗函数</label>
                  <select
                    id="fv-win"
                    value={draft.windowName}
                    onChange={e => onChange({ windowName: e.target.value as WindowName })}
                  >
                    <option value="rectangular">矩形窗 (Rectangular)</option>
                    <option value="hann">Hann 窗</option>
                    <option value="hamming">Hamming 窗</option>
                    <option value="blackman">Blackman 窗</option>
                    <option value="blackmanharris">Blackman-Harris 窗</option>
                    <option value="kaiser">Kaiser 窗</option>
                    <option value="chebwin">Dolph-Chebyshev 窗</option>
                  </select>
                </div>
                {draft.windowName === 'kaiser' && (
                  <div className="fv-field">
                    <div className="fv-label-row">
                      <label htmlFor="fv-beta">Kaiser β</label>
                      <button type="button" className="fv-inline-act" onClick={applyEstimatedKaiserBeta}>
                        按 Astop 估算
                      </button>
                    </div>
                    <input
                      id="fv-beta"
                      type="number"
                      step="any"
                      className="fv-num"
                      placeholder="留空按 Astop 自动计算"
                      value={draft.kaiserBeta}
                      onChange={e => onChange({ kaiserBeta: e.target.value })}
                    />
                  </div>
                )}
                {draft.windowName === 'chebwin' && (
                  <div className="fv-field">
                    <div className="fv-label-row">
                      <label htmlFor="fv-chebat">窗旁瓣衰减 (dB)</label>
                      <button
                        type="button"
                        className="fv-inline-act"
                        onClick={() => {
                          if (draft.astopDb.trim()) onChange({ chebSidelobe: draft.astopDb })
                        }}
                      >
                        同步 Astop
                      </button>
                    </div>
                    <input
                      id="fv-chebat"
                      type="number"
                      step="any"
                      className="fv-num"
                      placeholder="留空按 Astop 自动设定"
                      value={draft.chebSidelobe}
                      onChange={e => onChange({ chebSidelobe: e.target.value })}
                    />
                  </div>
                )}
              </>
            )}

            {draft.structure === 'fir' && draft.method === 'complex_ls' && (
              <div className="fv-field">
                <label htmlFor="fv-delay">目标群时延 (样点)</label>
                <input
                  id="fv-delay"
                  type="number"
                  step="any"
                  className="fv-num"
                  placeholder="留空默认 (L−1)/2"
                  value={draft.targetDelay}
                  onChange={e => onChange({ targetDelay: e.target.value })}
                />
              </div>
            )}
          </div>
        )}

        {/* Group 4: Amplitude specs */}
        <div className="fv-group">
          <div className="fv-group-head">
            <span>幅度指标</span>
            <span className="fv-tw-badge">目标增益 0 dB</span>
          </div>
          <div className="fv-grid-2">
            <div className={'fv-field' + (errorField === 'targets.apass_db' ? ' has-error' : '')}>
              <label htmlFor="fv-apass">
                Apass (dB)
                <span className={'fv-tag ' + (apassIsDesign ? 'design' : 'target')}>
                  {apassIsDesign ? '设计输入' : '验收参考'}
                </span>
              </label>
              <input
                id="fv-apass"
                type="number"
                step="any"
                min="0"
                className="fv-num"
                placeholder={apassIsDesign ? '必填' : '可选'}
                value={draft.apassDb}
                onChange={e => onChange({ apassDb: e.target.value })}
              />
            </div>
            <div className={'fv-field' + (errorField === 'targets.astop_db' ? ' has-error' : '')}>
              <label htmlFor="fv-astop">
                Astop (dB)
                <span className={'fv-tag ' + (astopIsDesign ? 'design' : 'target')}>
                  {astopIsDesign ? '设计输入' : '验收参考'}
                </span>
              </label>
              <input
                id="fv-astop"
                type="number"
                step="any"
                min="0"
                className="fv-num"
                placeholder={astopIsDesign ? '必填' : '可选'}
                value={draft.astopDb}
                onChange={e => onChange({ astopDb: e.target.value })}
              />
            </div>
          </div>
          <label className="fv-check-row">
            <input
              type="checkbox"
              checked={draft.checkAbsGain}
              onChange={e => onChange({ checkAbsGain: e.target.checked })}
            />
            <span>验收通带相对 0 dB 绝对增益偏差 ≤ Apass</span>
          </label>
          {draft.mode === 'A' && draft.fixedOrderStrategy === 'manual' && !astopIsDesign && (
            <div className="fv-hint-box">
              手动权重模式下 Astop 仅作验收线；要固定阶数保阻带，请切上方「保阻带 Ast」。
            </div>
          )}
        </div>

        {/* Mode B search bounds */}
        {draft.mode === 'B' && (
          <div className="fv-group">
            <div className="fv-group-head">搜索预算</div>
            {draft.structure === 'fir' ? (
              <>
                <div className="fv-grid-2">
                  <div className="fv-field">
                    <label htmlFor="fv-mintaps">最小抽头</label>
                    <input
                      id="fv-mintaps"
                      type="number"
                      min={3}
                      className="fv-num"
                      value={draft.minTaps}
                      onChange={e => onChange({ minTaps: e.target.value })}
                    />
                  </div>
                  <div className="fv-field">
                    <label htmlFor="fv-maxtaps">最大上限</label>
                    <input
                      id="fv-maxtaps"
                      type="number"
                      min={3}
                      max={2049}
                      className="fv-num"
                      value={draft.maxTaps}
                      onChange={e => onChange({ maxTaps: e.target.value })}
                    />
                  </div>
                </div>
                <label className="fv-check-row">
                  <input
                    type="checkbox"
                    checked={draft.oddTapsOnly}
                    onChange={e => onChange({ oddTapsOnly: e.target.checked })}
                  />
                  <span>仅允许奇数抽头（芯片对称约束）</span>
                </label>
              </>
            ) : (
              <div className="fv-field">
                <label htmlFor="fv-maxord">IIR 最大总阶数上限</label>
                <input
                  id="fv-maxord"
                  type="number"
                  min={2}
                  max={128}
                  className="fv-num"
                  value={draft.maxOrder}
                  onChange={e => onChange({ maxOrder: e.target.value })}
                />
              </div>
            )}
          </div>
        )}

        {errorMessage && (
          <div className="fv-group">
            <div className="fv-error-box" role="alert">
              {errorMessage}
            </div>
          </div>
        )}
      </div>

      {/* Sticky Obsidian CTA footer */}
      <div className="fv-params-footer">
        {busy ? (
          <button type="button" className="fv-cta cancel" onClick={onCancel}>
            <Square size={13} />
            取消计算
          </button>
        ) : (
          <button type="submit" className="fv-cta" disabled={!online}>
            {draft.mode === 'B' ? <Sparkles size={14} /> : <Play size={14} />}
            {draft.mode === 'B' ? '自动定阶并复验' : '设计并分析'}
          </button>
        )}
      </div>
    </form>
  )
}
