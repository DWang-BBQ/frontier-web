/** FVTool frontend data models, frequency-unit helpers, presets, and exact double-precision curve evaluator. */

export type DesignMode = 'A' | 'B'
export type FixedOrderStrategy = 'constrain_astop' | 'constrain_apass' | 'manual'
export type Structure = 'fir' | 'iir'
export type CoefficientType = 'real' | 'complex'
export type ResponseType = 'lowpass' | 'highpass' | 'bandpass' | 'bandstop'
export type FirMethod = 'equiripple' | 'least_squares' | 'window' | 'complex_ls'
export type IirMethod = 'butterworth' | 'cheby1' | 'cheby2' | 'elliptic'
export type FilterMethod = FirMethod | IirMethod
export type WindowName = 'rectangular' | 'hann' | 'hamming' | 'blackman' | 'blackmanharris' | 'kaiser' | 'chebwin'
export type FreqUnit = 'Hz' | 'kHz' | 'MHz' | 'GHz'
export type FrequencyRangeMode = 'single_sided' | 'full' | 'centered'
export type ComplexBandMode = 'auto' | 'prototype_shift' | 'absolute_bandpass'
export type AnalysisView =
  | 'magnitude'
  | 'phase'
  | 'magnitude_phase'
  | 'zero_phase'
  | 'group_delay'
  | 'phase_delay'
  | 'impulse'
  | 'step'
  | 'zero_pole'
export type LayoutMode = 'single' | 'dual' | 'quad'
export type ZoomToolMode = 'zoom_xy' | 'zoom_x' | 'zoom_y' | 'pan' | 'marker'
export type MagScale = 'db' | 'linear' | 'squared'
export type PhaseUnit = 'deg' | 'rad'
export type DelayUnit = 'samples' | 'ns'

export const FREQ_UNIT_SCALE: Record<FreqUnit, number> = {
  Hz: 1,
  kHz: 1e3,
  MHz: 1e6,
  GHz: 1e9,
}

export const SCHEME_COLORS = ['#256b89', '#b66c3d', '#248168', '#7965a6'] as const

export const VIEW_LABELS: Record<AnalysisView, string> = {
  magnitude: '幅频响应',
  phase: '相频响应',
  magnitude_phase: '幅相叠加',
  zero_phase: '零相位响应',
  group_delay: '群时延',
  phase_delay: '相位时延',
  impulse: '冲激响应',
  step: '阶跃响应',
  zero_pole: '零极点图',
}

export const FREQUENCY_VIEWS = new Set<AnalysisView>([
  'magnitude',
  'phase',
  'magnitude_phase',
  'zero_phase',
  'group_delay',
  'phase_delay',
])

export interface CapabilityMethod {
  id: FilterMethod
  label: string
  structure: Structure
  enabled: boolean
  disabled_reason: string | null
  parity?: 'odd' | 'any'
  parity_reason?: string | null
  min_taps?: number
  order_parity?: 'even' | 'any'
  order_parity_reason?: string | null
  min_total_order?: number
  supports_asymmetric_complex_bandpass?: boolean
  complex_strategy?: string
  apass_role_mode_a?: string
  astop_role_mode_a?: string
}

export interface CapabilitiesResponse {
  schema_version: string
  engine_version: string
  query: { structure: Structure; coefficient_type: CoefficientType; response: ResponseType }
  edges: Array<{ key: string; label: string; short: string }>
  methods: CapabilityMethod[]
  windows: Array<{ id: WindowName; label: string; params: Array<Record<string, unknown>> }>
  complex_options: {
    enabled: boolean
    default_frequency_range: FrequencyRangeMode
    supports_prototype_shift: boolean
    supports_absolute_bandpass: boolean
    supports_asymmetric_absolute_bandpass: boolean
    asymmetric_note: string | null
  }
}

export interface FirFilterData {
  structure: 'fir'
  coefficient_type: CoefficientType
  fs_hz: number | null
  z_power_order: string
  taps: number
  order: number
  b_real: number[]
  b_imag: number[]
}

export interface SosSectionData {
  section: number
  b0_re: number
  b0_im: number
  b1_re: number
  b1_im: number
  b2_re: number
  b2_im: number
  a0_re: number
  a0_im: number
  a1_re: number
  a1_im: number
  a2_re: number
  a2_im: number
}

export interface IirFilterData {
  structure: 'iir'
  coefficient_type: CoefficientType
  fs_hz: number | null
  z_power_order: string
  sos_sections: number
  order: number
  gain_real: number
  gain_imag: number
  sections: SosSectionData[]
}

export type FilterData = FirFilterData | IirFilterData

export interface BandSpec {
  kind: 'passband' | 'stopband'
  band_id: string
  f_start_hz: number
  f_end_hz: number
}

export interface PassbandMeasurement {
  band_id: string
  kind: 'passband'
  f_start_hz: number
  f_end_hz: number
  valid: boolean
  gain_min_db?: number
  gain_min_freq_hz?: number
  gain_max_db?: number
  gain_max_freq_hz?: number
  ripple_db?: number
  ripple_target_db?: number | null
  ripple_margin_db?: number | null
  ripple_status?: string
  abs_gain_error_db?: number
  abs_gain_margin_db?: number | null
  abs_gain_status?: string
  status: string
}

export interface StopbandMeasurement {
  band_id: string
  kind: 'stopband'
  f_start_hz: number
  f_end_hz: number
  valid: boolean
  max_gain_db?: number
  attenuation_db?: number
  worst_freq_hz?: number
  attenuation_target_db?: number | null
  attenuation_margin_db?: number | null
  status: string
}

export interface MeasurementResult {
  verdict: 'pass' | 'fail' | 'unset' | 'indeterminate' | 'borderline'
  verdict_label: string
  borderline_review: boolean
  borderline_detail: Record<string, unknown> | null
  grid: {
    independent_of_display: boolean
    half_axis_points: number
    two_sided: boolean
    refined: boolean
  }
  targets: {
    apass_db: number | null
    astop_db: number | null
    target_passband_gain_db: number
    check_abs_passband_gain: boolean
    abs_passband_gain_tol_db: number | null
  }
  passbands: PassbandMeasurement[]
  stopbands: StopbandMeasurement[]
  summary: {
    worst_passband_ripple_db: number | null
    worst_passband_ripple_margin_db: number | null
    worst_passband_abs_gain_error_db: number | null
    worst_passband_abs_gain_margin_db: number | null
    min_stopband_attenuation_db: number | null
    min_stopband_attenuation_margin_db: number | null
    worst_stopband_freq_hz: number | null
    worst_stopband_gain_db: number | null
  }
  group_delay: {
    available: boolean
    valid_coverage_ratio: number
    has_invalid_points: boolean
    mean_samples: number | null
    min_samples: number | null
    max_samples: number | null
    peak_to_peak_samples: number | null
    mean_ns: number | null
    peak_to_peak_ns: number | null
  }
  structure_info: {
    structure: Structure
    coefficient_type: CoefficientType
    fs_hz: number | null
    normalized_only: boolean
    taps: number | null
    order: number
    sos_sections: number | null
    nominal_transition_widths_hz: Array<{ name: string; width_hz: number }>
    max_pole_radius: number
    stability_margin: number
    is_stable: boolean
    phase_property: string
    fir_type: string | null
    nominal_group_delay_samples: number | null
    nominal_group_delay_ns: number | null
  }
  warnings: string[]
}

export interface AnalysisResult {
  normalized_only: boolean
  fs_hz: number | null
  frequency_range: FrequencyRangeMode
  normalized_axis_unit: string
  frequency_axis?: {
    range: FrequencyRangeMode
    num_points: number
    normalized_unit: string
    freqs_norm: number[]
    freqs_hz: number[] | null
  }
  magnitude?: {
    h_real: Array<number | null>
    h_imag: Array<number | null>
    linear: Array<number | null>
    squared: Array<number | null>
    db: Array<number | null>
  }
  phase?: {
    wrapped_rad: Array<number | null>
    wrapped_deg: Array<number | null>
    unwrapped_rad: Array<number | null>
    unwrapped_deg: Array<number | null>
    unwrap_reference: { freq_norm: number; freq_hz: number | null; phase_rad: number; strategy: string }
  }
  zero_phase?: {
    available: boolean
    reason: string | null
    fir_type: string | null
    compensation_delay_samples?: number
    amplitude: Array<number | null> | null
  }
  group_delay?: {
    samples: Array<number | null>
    ns: Array<number | null> | null
    valid: boolean[]
    invalid_count: number
  }
  phase_delay?: {
    samples: Array<number | null>
    ns: Array<number | null> | null
    valid: boolean[]
    invalid_count: number
    dc_undefined_note: string
  }
  impulse?: {
    n: number[]
    time_ns: number[] | null
    real: Array<number | null>
    imag: Array<number | null>
    magnitude: Array<number | null>
    is_complex: boolean
    truncation_length: number
    is_truncated: boolean
  }
  step?: {
    n: number[]
    time_ns: number[] | null
    real: Array<number | null>
    imag: Array<number | null>
    magnitude: Array<number | null>
    is_complex: boolean
    truncation_length: number
    is_truncated: boolean
  }
  zero_pole?: {
    zeros: Array<{ real: number; imag: number; radius: number; angle_rad: number; multiplicity: number }>
    poles: Array<{ real: number; imag: number; radius: number; angle_rad: number; multiplicity: number }>
    zero_count: number
    pole_count: number
    max_pole_radius: number
    stability_margin: number
    is_stable: boolean
    numerical_sensitivity_warning: boolean
    warnings: string[]
  }
  swept_sine?: {
    source: string
    theory_source: string
    status: string
    all_converged: boolean
    is_stable: boolean
    max_pole_radius: number
    transient_samples_removed?: number
    total_sim_samples?: number
    stability_criterion: string
    convergence_criterion: string
    warning: string | null
    tones: Array<{
      freq_norm: number
      freq_hz: number | null
      mag_sim_db: number | null
      mag_theory_db: number | null
      complex_error_abs: number | null
      mag_error_db: number | null
      phase_error_deg: number | null
      converged: boolean
    }>
    summary: {
      tone_count?: number
      unconverged_count: number
      max_complex_error: number | null
      max_mag_error_db: number | null
    }
  }
}

export interface DesignRecord {
  schema_version: string
  design_id: string
  request_id?: string | null
  name: string
  source: string
  created_at: number
  request: Record<string, unknown> | null
  resolved_params: Record<string, unknown> | null
  filter: FilterData
  targets: MeasurementResult['targets'] | null
  measurement: MeasurementResult
  search_record: Record<string, unknown> | null
  validation_info?: Record<string, unknown>
  warnings: string[]
  engine: Record<string, string>
}

export interface PinnedScheme {
  id: string
  name: string
  color: string
  visible: boolean
  record: DesignRecord
  analysis: AnalysisResult
  remeasured?: MeasurementResult | null
}

export interface MarkerPoint {
  id: number
  label: string
  /** Frequency in normalized units (×π rad/sample) when normalized axis, OR physical Hz when physical axis. */
  freqHz: number | null
  freqNorm: number
  source: '曲线拾取' | '拖拽拾取' | '精确求值'
}

export interface FvtoolDraft {
  name: string
  mode: DesignMode
  fixedOrderStrategy: FixedOrderStrategy
  structure: Structure
  coefficientType: CoefficientType
  response: ResponseType
  method: FilterMethod
  fsUnit: FreqUnit
  fsValue: string
  taps: string
  totalOrder: string
  complexBandMode: ComplexBandMode
  shiftValue: string
  edges: {
    fpass: string
    fstop: string
    fstop1: string
    fpass1: string
    fpass2: string
    fstop2: string
  }
  wStopOverWPass: string
  windowName: WindowName
  kaiserBeta: string
  chebSidelobe: string
  targetDelay: string
  criticalFreqsOverride: number[] | null
  apassDb: string
  astopDb: string
  checkAbsGain: boolean
  minTaps: string
  maxTaps: string
  oddTapsOnly: boolean
  maxOrder: string
}

export interface FvtoolPreset {
  id: string
  label: string
  hint: string
  draft: Partial<FvtoolDraft>
}

export function suggestedDesignName({ structure, response, edges, fsUnit, astopDb }: FvtoolDraft): string {
  const labels = { lowpass: '低通', highpass: '高通', bandpass: '带通', bandstop: '带阻' }
  const frequencies = {
    lowpass: [edges.fpass, edges.fstop],
    highpass: [edges.fstop, edges.fpass],
    bandpass: [edges.fpass1, edges.fpass2],
    bandstop: [edges.fstop1, edges.fstop2],
  }[response]
  const parts = [`${structure.toUpperCase()} ${labels[response]}`]
  if (frequencies.every(Boolean)) parts.push(`${frequencies.join('/')} ${fsUnit}`)
  if (astopDb) parts.push(`${astopDb} dB`)
  return parts.join(' · ')
}

export function editDesignDraft(draft: FvtoolDraft, patch: Partial<FvtoolDraft>): FvtoolDraft {
  const next = { ...draft, ...patch }
  if (patch.name === undefined && draft.name === suggestedDesignName(draft)) {
    next.name = suggestedDesignName(next)
  }
  return next
}

export function createBaseDraft(initialTaps?: number): FvtoolDraft {
  return {
    name: '方案 A · 135/155 MHz 45 dB',
    mode: 'B',
    fixedOrderStrategy: 'constrain_astop',
    structure: 'fir',
    coefficientType: 'real',
    response: 'lowpass',
    method: 'equiripple',
    fsUnit: 'MHz',
    fsValue: '368.64',
    taps: String(initialTaps ?? 65),
    totalOrder: '8',
    complexBandMode: 'absolute_bandpass',
    shiftValue: '50',
    edges: {
      fpass: '135',
      fstop: '155',
      fstop1: '10',
      fpass1: '30',
      fpass2: '70',
      fstop2: '90',
    },
    wStopOverWPass: '5.7564',
    windowName: 'kaiser',
    kaiserBeta: '',
    chebSidelobe: '',
    targetDelay: '',
    criticalFreqsOverride: null,
    apassDb: '0.1',
    astopDb: '45',
    checkAbsGain: true,
    minTaps: '3',
    maxTaps: '257',
    oddTapsOnly: false,
    maxOrder: '32',
  }
}

export const FVTOOL_PRESETS: FvtoolPreset[] = [
  {
    id: 'case-a',
    label: '宽带低通',
    hint: '自动定阶 · 通带截止 135 MHz · 过渡带宽 20 MHz',
    draft: {
      name: '方案 A · 135/155 MHz 45 dB',
      mode: 'B',
      structure: 'fir',
      coefficientType: 'real',
      response: 'lowpass',
      method: 'equiripple',
      fsUnit: 'MHz',
      fsValue: '368.64',
      edges: { fpass: '135', fstop: '155', fstop1: '10', fpass1: '30', fpass2: '70', fstop2: '90' },
      apassDb: '0.1',
      astopDb: '45',
      oddTapsOnly: false,
      criticalFreqsOverride: null,
    },
  },
  {
    id: 't01',
    label: '等纹波低通',
    hint: '固定 65 抽头 · 通带截止 90 MHz · 阻带起始 110 MHz',
    draft: {
      name: 'T01 · 等纹波 L=65',
      mode: 'A',
      fixedOrderStrategy: 'manual',
      structure: 'fir',
      coefficientType: 'real',
      response: 'lowpass',
      method: 'equiripple',
      fsUnit: 'MHz',
      fsValue: '368.64',
      taps: '65',
      edges: { fpass: '90', fstop: '110', fstop1: '10', fpass1: '30', fpass2: '70', fstop2: '90' },
      wStopOverWPass: '5.7564',
      apassDb: '0.1',
      astopDb: '60',
      criticalFreqsOverride: null,
    },
  },
  {
    id: 't03',
    label: '高衰减低通',
    hint: '自动定阶 · 通带纹波上限 0.1 dB · 阻带衰减下限 60 dB',
    draft: {
      name: 'T03 · 自动定阶 0.1/60 dB',
      mode: 'B',
      structure: 'fir',
      coefficientType: 'real',
      response: 'lowpass',
      method: 'equiripple',
      fsUnit: 'MHz',
      fsValue: '368.64',
      edges: { fpass: '90', fstop: '110', fstop1: '10', fpass1: '30', fpass2: '70', fstop2: '90' },
      apassDb: '0.1',
      astopDb: '60',
      oddTapsOnly: false,
      criticalFreqsOverride: null,
    },
  },
  {
    id: 't05',
    label: '复系数带通',
    hint: '固定 65 抽头 · 中心频率 +50 MHz · 通带 +30 至 +70 MHz',
    draft: {
      name: 'T05 · 复带通 +50 MHz',
      mode: 'A',
      fixedOrderStrategy: 'manual',
      structure: 'fir',
      coefficientType: 'complex',
      response: 'bandpass',
      method: 'equiripple',
      complexBandMode: 'absolute_bandpass',
      fsUnit: 'MHz',
      fsValue: '368.64',
      taps: '65',
      edges: { fpass: '20', fstop: '40', fstop1: '10', fpass1: '30', fpass2: '70', fstop2: '90' },
      wStopOverWPass: '5.7564',
      apassDb: '0.1',
      astopDb: '60',
      criticalFreqsOverride: null,
    },
  },
  {
    id: 't06-ellip',
    label: '椭圆低通',
    hint: '自动定阶 · 通带纹波上限 0.1 dB · 阻带衰减下限 45 dB',
    draft: {
      name: 'T06 · Elliptic IIR 45 dB',
      mode: 'B',
      structure: 'iir',
      coefficientType: 'real',
      response: 'lowpass',
      method: 'elliptic',
      fsUnit: 'MHz',
      fsValue: '368.64',
      totalOrder: '8',
      edges: { fpass: '135', fstop: '155', fstop1: '35', fpass1: '55', fpass2: '105', fstop2: '125' },
      apassDb: '0.1',
      astopDb: '45',
      criticalFreqsOverride: null,
    },
  },
]

export function convertUnitValue(raw: string, from: FreqUnit, to: FreqUnit): string {
  const n = Number(raw)
  if (!raw.trim() || !Number.isFinite(n)) return raw
  const hz = n * FREQ_UNIT_SCALE[from]
  const out = hz / FREQ_UNIT_SCALE[to]
  return Number(out.toPrecision(10)).toString()
}

/** Reopen an immutable snapshot without sending a new design request. */
export function draftFromRecord(record: DesignRecord): FvtoolDraft {
  const d = createBaseDraft()
  const {filter, request: r} = record
  d.name = record.name
  d.structure = filter.structure
  d.coefficientType = filter.coefficient_type
  d.method = filter.structure === 'fir' ? 'equiripple' : 'elliptic'
  if (filter.fs_hz) d.fsValue = String(filter.fs_hz / FREQ_UNIT_SCALE.MHz)
  if (filter.structure === 'fir') d.taps = String(filter.taps)
  else d.totalOrder = String(filter.order)
  if (!r) return d
  d.mode = r.mode === 'A' ? 'A' : 'B'
  if (['lowpass','highpass','bandpass','bandstop'].includes(String(r.response))) d.response = r.response as ResponseType
  if (typeof r.method === 'string') d.method = r.method as FilterMethod
  const options = (r.algorithm_options ?? {}) as Record<string, unknown>
  const window = (options.window_params ?? {}) as Record<string, unknown>
  const search = (r.search_options ?? {}) as Record<string, unknown>
  const targets = (r.targets ?? {}) as Record<string, unknown>
  const edges = (r.edges_hz ?? {}) as Record<string, unknown>
  for (const key of Object.keys(d.edges) as Array<keyof FvtoolDraft['edges']>) {
    if (typeof edges[key] === 'number') d.edges[key] = String(edges[key] / FREQ_UNIT_SCALE.MHz)
  }
  if (typeof r.shift_hz === 'number') d.shiftValue = String(r.shift_hz / FREQ_UNIT_SCALE.MHz)
  if (d.coefficientType === 'complex') d.complexBandMode = r.complex_band_mode === 'absolute_bandpass' ? 'absolute_bandpass' : 'prototype_shift'
  d.apassDb = String(targets.apass_db ?? '')
  d.astopDb = String(targets.astop_db ?? '')
  d.checkAbsGain = targets.check_abs_passband_gain !== false
  if (options.fixed_order_strategy) d.fixedOrderStrategy = options.fixed_order_strategy as FixedOrderStrategy
  d.wStopOverWPass = String(options.w_stop_over_w_pass ?? '')
  d.windowName = (options.window ?? d.windowName) as WindowName
  d.kaiserBeta = String(window.beta ?? '')
  d.chebSidelobe = String(window.sidelobe_attenuation_db ?? '')
  d.targetDelay = String(options.target_delay_samples ?? '')
  if (Array.isArray(options.critical_frequencies_hz)) d.criticalFreqsOverride = options.critical_frequencies_hz.map(Number)
  d.minTaps = String(search.min_taps ?? d.minTaps)
  d.maxTaps = String(search.max_taps ?? d.maxTaps)
  d.maxOrder = String(search.max_order ?? d.maxOrder)
  d.oddTapsOnly = Array.isArray(search.allowed_taps) && search.allowed_taps.every(n => n % 2 === 1)
  return d
}

export function buildEdgesPayload(draft: FvtoolDraft): Record<string, number> {
  const scale = FREQ_UNIT_SCALE[draft.fsUnit]
  const pick = (k: keyof FvtoolDraft['edges']) => Number(draft.edges[k]) * scale
  if (draft.response === 'lowpass') return { fpass: pick('fpass'), fstop: pick('fstop') }
  if (draft.response === 'highpass') return { fstop: pick('fstop'), fpass: pick('fpass') }
  if (draft.response === 'bandpass') {
    return { fstop1: pick('fstop1'), fpass1: pick('fpass1'), fpass2: pick('fpass2'), fstop2: pick('fstop2') }
  }
  return { fpass1: pick('fpass1'), fstop1: pick('fstop1'), fstop2: pick('fstop2'), fpass2: pick('fpass2') }
}

/** Build strict request body for POST /api/fvtool/design (hidden fields are never leaked). */
export function buildDesignPayload(draft: FvtoolDraft, requestId: string): Record<string, unknown> {
  const scale = FREQ_UNIT_SCALE[draft.fsUnit]
  const fsHz = Number(draft.fsValue) * scale
  const edgesHz = buildEdgesPayload(draft)

  const targets: Record<string, unknown> = {
    check_abs_passband_gain: draft.checkAbsGain,
  }
  if (draft.apassDb.trim() !== '') targets.apass_db = Number(draft.apassDb)
  if (draft.astopDb.trim() !== '') targets.astop_db = Number(draft.astopDb)

  const algorithmOptions: Record<string, unknown> = {}
  if (draft.mode === 'A') {
    algorithmOptions.fixed_order_strategy = draft.fixedOrderStrategy
  }
  if (draft.structure === 'fir') {
    if (
      draft.mode === 'A' &&
      draft.fixedOrderStrategy === 'manual' &&
      ['equiripple', 'least_squares', 'complex_ls'].includes(draft.method)
    ) {
      if (draft.wStopOverWPass.trim() !== '') algorithmOptions.w_stop_over_w_pass = Number(draft.wStopOverWPass)
    }
    if (draft.method === 'window') {
      algorithmOptions.window = draft.windowName
      const wp: Record<string, number> = {}
      if (draft.windowName === 'kaiser' && draft.kaiserBeta.trim() !== '') wp.beta = Number(draft.kaiserBeta)
      if (draft.windowName === 'chebwin' && draft.chebSidelobe.trim() !== '') {
        wp.sidelobe_attenuation_db = Number(draft.chebSidelobe)
      }
      if (Object.keys(wp).length) algorithmOptions.window_params = wp
    }
    if (draft.method === 'complex_ls' && draft.targetDelay.trim() !== '') {
      algorithmOptions.target_delay_samples = Number(draft.targetDelay)
    }
  } else if (draft.mode === 'A' && draft.fixedOrderStrategy === 'manual' && draft.criticalFreqsOverride && draft.criticalFreqsOverride.length > 0) {
    algorithmOptions.critical_frequencies_hz = draft.criticalFreqsOverride
  }

  const searchOptions: Record<string, unknown> = {}
  if (draft.mode === 'B') {
    if (draft.structure === 'fir') {
      const minT = Number(draft.minTaps)
      const maxT = Number(draft.maxTaps)
      searchOptions.min_taps = minT
      searchOptions.max_taps = maxT
      if (draft.oddTapsOnly && Number.isInteger(minT) && Number.isInteger(maxT) && minT >= 3 && maxT >= minT) {
        const list: number[] = []
        for (let l = minT % 2 === 1 ? minT : minT + 1; l <= maxT; l += 2) list.push(l)
        searchOptions.allowed_taps = list
      }
    } else {
      searchOptions.max_order = Number(draft.maxOrder)
    }
  }

  const body: Record<string, unknown> = {
    request_id: requestId,
    name: draft.name.trim() || undefined,
    mode: draft.mode,
    structure: draft.structure,
    coefficient_type: draft.coefficientType,
    response: draft.response,
    method: draft.method,
    fs_hz: fsHz,
    edges_hz: edgesHz,
    algorithm_options: algorithmOptions,
    targets,
    include_analysis: true,
    analysis_options: {
      num_points: 2048,
      frequency_range: draft.coefficientType === 'complex' ? 'centered' : 'single_sided',
    },
  }

  if (draft.mode === 'A') {
    if (draft.structure === 'fir') body.taps = Number(draft.taps)
    else body.total_order = Number(draft.totalOrder)
  } else {
    body.search_options = searchOptions
  }

  if (draft.coefficientType === 'complex') {
    const useAbsBp = draft.response === 'bandpass' && draft.complexBandMode === 'absolute_bandpass'
    body.complex_band_mode = useAbsBp ? 'absolute_bandpass' : 'prototype_shift'
    if (!useAbsBp) body.shift_hz = Number(draft.shiftValue) * scale
  }

  return body
}

/** Copy a Mode B result into Mode A draft preserving exact resolved taps/order, weights, and critical frequencies. */
export function copyResultToModeA(current: FvtoolDraft, record: DesignRecord): FvtoolDraft {
  const rp = (record.resolved_params ?? {}) as Record<string, unknown>
  const next: FvtoolDraft = {
    ...current,
    mode: 'A',
    fixedOrderStrategy: 'manual',
    name: current.name.replace(/自动定阶|Mode B/g, '').trim() + ' (A 复现)',
  }
  if (record.filter.structure === 'fir') {
    next.taps = String(record.filter.taps)
    if (typeof rp.w_stop_over_w_pass === 'number') {
      next.wStopOverWPass = Number(rp.w_stop_over_w_pass.toPrecision(8)).toString()
    }
    if (typeof rp.beta === 'number') next.kaiserBeta = Number(rp.beta.toPrecision(6)).toString()
    if (typeof rp.sidelobe_attenuation_db === 'number') next.chebSidelobe = Number(rp.sidelobe_attenuation_db.toPrecision(6)).toString()
    next.criticalFreqsOverride = null
  } else {
    next.totalOrder = String(record.filter.order)
    if (Array.isArray(rp.critical_frequencies_hz)) {
      next.criticalFreqsOverride = rp.critical_frequencies_hz.map(Number).filter(Number.isFinite)
    }
  }
  return next
}

// ---------------------------------------------------------------------------
// Exact double-precision local evaluator for 60fps MATLAB dynamic zoom & marker scrubbing
// ---------------------------------------------------------------------------

export interface EvalPoint {
  wRad: number
  hReal: number
  hImag: number
  magLinear: number
  magSquared: number
  magDb: number
  phaseWrappedRad: number
  phaseWrappedDeg: number
  gdSamples: number | null
  gdNs: number | null
  gdValid: boolean
}

export function evaluateFilterAtOmega(flt: FilterData, wRad: number): EvalPoint {
  if (flt.structure === 'fir') {
    let br = 0
    let bi = 0
    let rbr = 0
    let rbi = 0
    const re = flt.b_real
    const im = flt.b_imag
    for (let k = 0; k < re.length; k++) {
      const c = Math.cos(wRad * k)
      const s = -Math.sin(wRad * k)
      const hre = re[k]
      const him = im[k] ?? 0
      const termRe = hre * c - him * s
      const termIm = hre * s + him * c
      br += termRe
      bi += termIm
      rbr += k * termRe
      rbi += k * termIm
    }
    const mag2 = br * br + bi * bi
    const mag = Math.sqrt(mag2)
    const db = 20 * Math.log10(Math.max(mag, 1e-15))
    const phaseRad = Math.atan2(bi, br)
    const gdValid = Number.isFinite(mag) && mag > 1e-10
    const gdSamp = gdValid ? (rbr * br + rbi * bi) / mag2 : null
    const gdNs = gdSamp !== null && flt.fs_hz ? (gdSamp * 1e9) / flt.fs_hz : null
    return {
      wRad,
      hReal: br,
      hImag: bi,
      magLinear: mag,
      magSquared: mag2,
      magDb: db,
      phaseWrappedRad: phaseRad,
      phaseWrappedDeg: (phaseRad * 180) / Math.PI,
      gdSamples: gdSamp,
      gdNs,
      gdValid,
    }
  }

  // IIR SOS cascade
  const c1 = Math.cos(wRad)
  const s1 = -Math.sin(wRad)
  const c2 = Math.cos(2 * wRad)
  const s2 = -Math.sin(2 * wRad)
  let hr = flt.gain_real
  let hi = flt.gain_imag
  let gd = 0
  let gdValid = true

  for (const sec of flt.sections) {
    const b1c = sec.b1_re * c1 - sec.b1_im * s1
    const b1s = sec.b1_re * s1 + sec.b1_im * c1
    const b2c = sec.b2_re * c2 - sec.b2_im * s2
    const b2s = sec.b2_re * s2 + sec.b2_im * c2
    const br = sec.b0_re + b1c + b2c
    const bi = sec.b0_im + b1s + b2s
    const rbr = b1c + 2 * b2c
    const rbi = b1s + 2 * b2s

    const a1c = sec.a1_re * c1 - sec.a1_im * s1
    const a1s = sec.a1_re * s1 + sec.a1_im * c1
    const a2c = sec.a2_re * c2 - sec.a2_im * s2
    const a2s = sec.a2_re * s2 + sec.a2_im * c2
    const ar = sec.a0_re + a1c + a2c
    const ai = sec.a0_im + a1s + a2s
    const rar = a1c + 2 * a2c
    const rai = a1s + 2 * a2s

    const b2m = br * br + bi * bi
    const a2m = ar * ar + ai * ai
    if (a2m < 1e-24) {
      hr = Number.NaN
      hi = Number.NaN
      gdValid = false
      break
    }
    const qRe = (br * ar + bi * ai) / a2m
    const qIm = (bi * ar - br * ai) / a2m
    const nextHr = hr * qRe - hi * qIm
    const nextHi = hr * qIm + hi * qRe
    hr = nextHr
    hi = nextHi

    if (b2m < 1e-20 || a2m < 1e-20) {
      gdValid = false
    } else {
      gd += (rbr * br + rbi * bi) / b2m - (rar * ar + rai * ai) / a2m
    }
  }

  const mag2 = hr * hr + hi * hi
  const mag = Math.sqrt(mag2)
  const db = Number.isFinite(mag) ? 20 * Math.log10(Math.max(mag, 1e-15)) : Number.NaN
  const phaseRad = Math.atan2(hi, hr)
  const gdSamp = gdValid && Number.isFinite(gd) ? gd : null
  const gdNs = gdSamp !== null && flt.fs_hz ? (gdSamp * 1e9) / flt.fs_hz : null
  return {
    wRad,
    hReal: hr,
    hImag: hi,
    magLinear: mag,
    magSquared: mag2,
    magDb: db,
    phaseWrappedRad: phaseRad,
    phaseWrappedDeg: (phaseRad * 180) / Math.PI,
    gdSamples: gdSamp,
    gdNs,
    gdValid: gdSamp !== null,
  }
}

export function formatFreq(hz: number | null | undefined, unit: FreqUnit, digits = 3): string {
  if (hz === null || hz === undefined || !Number.isFinite(hz)) return '—'
  return `${(hz / FREQ_UNIT_SCALE[unit]).toFixed(digits)} ${unit}`
}

export function formatDb(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  return `${v.toFixed(digits)} dB`
}

export function formatMargin(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)} dB`
}
