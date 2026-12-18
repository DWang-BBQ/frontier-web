import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2, RotateCcw, X } from 'lucide-react'
import {
  evaluateFilterAtOmega,
  FREQ_UNIT_SCALE,
  FREQUENCY_VIEWS,
  VIEW_LABELS,
  type AnalysisResult,
  type AnalysisView,
  type BandSpec,
  type DelayUnit,
  type DesignRecord,
  type FrequencyRangeMode,
  type FreqUnit,
  type MagScale,
  type MarkerPoint,
  type PhaseUnit,
  type ZoomToolMode,
} from './types'

export interface ChartScheme {
  id: string
  name: string
  color: string
  visible: boolean
  isPrimary: boolean
  record: DesignRecord
  analysis: AnalysisResult
}

export interface RangePair {
  min: number
  max: number
}

interface FvtoolCanvasProps {
  panelIndex: number
  view: AnalysisView
  onChangeView: (v: AnalysisView) => void
  maximized: boolean
  onToggleMaximize: () => void
  schemes: ChartScheme[]
  tool: ZoomToolMode
  freqRange: FrequencyRangeMode
  normalizedAxis: boolean
  freqUnit: FreqUnit
  showMask: boolean
  showSweptSine: boolean
  magScale: MagScale
  phaseWrapped: boolean
  phaseUnit: PhaseUnit
  delayUnit: DelayUnit
  timeComplexMode: 're_im' | 'mag'
  /** Shared frequency X range in display units (either physical `freqUnit` or normalized `×π`). */
  freqXRange: RangePair
  fullFreqXRange: RangePair
  onChangeFreqXRange: (next: RangePair, pushUndo?: boolean) => void
  /** Per-panel independent Y range (undefined means auto-fit default). */
  yRange?: RangePair
  onChangeYRange: (next: RangePair | undefined, pushUndo?: boolean) => void
  markers: MarkerPoint[]
  onAddMarker: (freqDisplay: number, source: MarkerPoint['source']) => void
  onMoveMarker: (id: number, freqDisplay: number) => void
  hoverFreqDisplay: number | null
  onHoverFreqDisplay: (f: number | null) => void
  bands: BandSpec[]
  astopTargetDb: number | null
  apassTargetDb: number | null
  showInset: boolean
  onCloseInset: () => void
  onPassbandZoom: () => void
}

const PAD = { left: 58, right: 20, top: 14, bottom: 30 }
const PAD_DUAL = { left: 58, right: 54, top: 14, bottom: 30 }

function niceTicks(min: number, max: number, count: number): number[] {
  const span = max - min
  if (!(span > 0) || !Number.isFinite(span)) return [min]
  const rough = span / Math.max(2, count)
  const mag = 10 ** Math.floor(Math.log10(rough))
  const norm = rough / mag
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag
  const start = Math.ceil(min / step) * step
  const ticks: number[] = []
  for (let v = start; v <= max + step * 1e-6; v += step) {
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v)
    if (ticks.length > 22) break
  }
  return ticks
}

function fmtTick(v: number, span: number): string {
  if (Math.abs(span) < 0.02) return v.toFixed(4)
  if (Math.abs(span) < 0.4) return v.toFixed(3)
  if (Math.abs(span) < 4) return v.toFixed(2)
  if (Math.abs(span) < 40) return v.toFixed(1)
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}

function defaultYRangeForView(
  view: AnalysisView,
  schemes: ChartScheme[],
  magScale: MagScale,
  phaseWrapped: boolean,
  phaseUnit: PhaseUnit,
  delayUnit: DelayUnit,
): RangePair {
  const visible = schemes.filter(s => s.visible)
  if (view === 'magnitude' || view === 'magnitude_phase') {
    if (magScale === 'db') return { min: -100, max: 6 }
    return { min: -0.05, max: 1.15 }
  }
  if (view === 'phase') {
    if (phaseWrapped) return phaseUnit === 'deg' ? { min: -190, max: 190 } : { min: -3.3, max: 3.3 }
    let lo = Infinity
    let hi = -Infinity
    for (const s of visible) {
      const arr = phaseUnit === 'deg' ? s.analysis.phase?.unwrapped_deg : s.analysis.phase?.unwrapped_rad
      if (!arr) continue
      for (const v of arr) {
        if (v !== null && Number.isFinite(v)) {
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
      }
    }
    if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) {
      const m = (hi - lo) * 0.08
      return { min: lo - m, max: hi + m }
    }
    return phaseUnit === 'deg' ? { min: -360, max: 60 } : { min: -6.5, max: 1 }
  }
  if (view === 'zero_phase') return { min: -0.2, max: 1.2 }
  if (view === 'group_delay' || view === 'phase_delay') {
    let lo = Infinity
    let hi = -Infinity
    for (const s of visible) {
      const block = view === 'group_delay' ? s.analysis.group_delay : s.analysis.phase_delay
      const arr = delayUnit === 'ns' && block?.ns ? block.ns : block?.samples
      if (!arr) continue
      for (const v of arr) {
        if (v !== null && Number.isFinite(v)) {
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
      }
    }
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      if (hi - lo < 1e-3) {
        const pad = Math.max(Math.abs(lo) * 0.15, delayUnit === 'ns' ? 6 : 3)
        return { min: lo - pad, max: hi + pad }
      }
      const m = (hi - lo) * 0.12
      return { min: lo - m, max: hi + m }
    }
    return { min: 0, max: 40 }
  }
  return { min: -1, max: 1 }
}

/** Convert frequency display value (physical freqUnit or normalized ×π) into angular omega (rad/sample) for a scheme. */
function displayFreqToOmega(
  freqDisplay: number,
  schemeFsHz: number | null,
  normalizedAxis: boolean,
  freqUnit: FreqUnit,
  freqRange: FrequencyRangeMode,
): number | null {
  if (normalizedAxis) {
    return freqDisplay * Math.PI
  }
  if (!schemeFsHz || schemeFsHz <= 0) return null
  const hz = freqDisplay * FREQ_UNIT_SCALE[freqUnit]
  const nyq = schemeFsHz / 2
  // Do not extrapolate outside this scheme's valid sampling range
  if (freqRange === 'single_sided' && (hz < -1e-9 || hz > nyq + 1e-9)) return null
  if (freqRange === 'centered' && (hz < -nyq - 1e-9 || hz > nyq + 1e-9)) return null
  if (freqRange === 'full' && (hz < -1e-9 || hz > schemeFsHz + 1e-9)) return null
  return (2 * Math.PI * hz) / schemeFsHz
}

function sampleBackendArray(xs: number[], ys: Array<number | null>, xTarget: number): number | null {
  if (xs.length < 2) return null
  if (xTarget < xs[0] - 1e-12 || xTarget > xs[xs.length - 1] + 1e-12) return null
  // Binary search
  let lo = 0
  let hi = xs.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (xs[mid] <= xTarget) lo = mid
    else hi = mid
  }
  const y0 = ys[lo]
  const y1 = ys[hi]
  if (y0 === null || y1 === null || !Number.isFinite(y0) || !Number.isFinite(y1)) return null
  const dx = xs[hi] - xs[lo]
  const t = dx > 0 ? (xTarget - xs[lo]) / dx : 0
  return y0 + t * (y1 - y0)
}

// Only use empty space below a wide, flat passband. Cache the sampled
// points independently of cursor motion on the main canvas.
function passbandTrace(analysis: AnalysisResult, edgeHz: number) {
  const freq = analysis.frequency_axis?.freqs_hz
  const db = analysis.magnitude?.db
  if (!freq || !db || analysis.frequency_range !== 'single_sided') return null
  const count = freq.findIndex(f => f > edgeHz)
  if (count < 2 || edgeHz < freq[freq.length - 1] * .64) return null
  const samples: number[] = []
  for (let i = 0; i < count; i++) {
    const value = db[i]
    if (value === null || !Number.isFinite(value)) return null
    samples.push(value)
  }
  const limit = Math.max(...samples.map(Math.abs))
  if (limit > 3 || limit < 1e-7) return null
  const bound = Number((limit * 1.1).toPrecision(2))
  const points = samples.map((v, i) => `${100 * freq[i] / edgeHz},${50 - 50 * v / bound}`).join(' ')
  return {bound, points}
}

function PassbandInset({analysis, edgeHz, unit, color, zoom, close}: {
  analysis: AnalysisResult
  edgeHz: number
  unit: FreqUnit
  color: string
  zoom: () => void
  close: () => void
}) {
  const trace = useMemo(() => passbandTrace(analysis, edgeHz), [analysis, edgeHz])
  if (!trace) return null
  const {bound, points} = trace
  return <aside className="fv-inset" aria-label="通带局部放大">
    <header>
      <strong>通带纹波</strong>
      <span className="fv-num">0 – {Number((edgeHz / FREQ_UNIT_SCALE[unit]).toPrecision(6))} {unit}</span>
      <button className="fv-mini-btn" title="放大通带" onClick={zoom}><Maximize2 size={13}/></button>
      <button className="fv-mini-btn" title="关闭通带局部图" onClick={close}><X size={14}/></button>
    </header>
    <div className="fv-inset-body fv-num">
      <div><span>{bound}</span><span>0 dB</span><span>−{bound}</span></div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 50 H100" stroke="#d9dfdf" vectorEffect="non-scaling-stroke"/>
        <polyline points={points} fill="none" stroke={color} strokeWidth="1.4" vectorEffect="non-scaling-stroke"/>
      </svg>
    </div>
  </aside>
}

export function FvtoolCanvas(props: FvtoolCanvasProps) {
  const {
    view, onChangeView, maximized, onToggleMaximize, schemes, tool, freqRange, normalizedAxis, freqUnit,
    showMask, showSweptSine, magScale, phaseWrapped, phaseUnit, delayUnit, timeComplexMode,
    freqXRange, fullFreqXRange, onChangeFreqXRange, yRange, onChangeYRange,
    markers, onAddMarker, onMoveMarker, hoverFreqDisplay, onHoverFreqDisplay,
    bands, astopTargetDb, apassTargetDb,
  } = props

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [sizeTick, setSizeTick] = useState(0)
  const isFreqView = FREQUENCY_VIEWS.has(view)
  const primary = schemes.find(s => s.isPrimary) ?? schemes[0]
  const primaryDesignId = primary?.record.design_id ?? ''
  const localScopeKey = `${primaryDesignId}:${view}`
  const [localZoom, setLocalZoom] = useState<{
    scope: string
    timeX: RangePair | null
    timeY: RangePair | null
    zp: number
  }>({ scope: localScopeKey, timeX: null, timeY: null, zp: 1.35 })

  const timeXZoom = localZoom.scope === localScopeKey ? localZoom.timeX : null
  const timeYZoom = localZoom.scope === localScopeKey ? localZoom.timeY : null
  const zpZoom = localZoom.scope === localScopeKey ? localZoom.zp : 1.35

  const setTimeXZoom = (next: RangePair | null) =>
    setLocalZoom(prev => ({
      scope: localScopeKey,
      timeX: next,
      timeY: prev.scope === localScopeKey ? prev.timeY : null,
      zp: prev.scope === localScopeKey ? prev.zp : 1.35,
    }))
  const setZpZoom = (fn: (cur: number) => number) =>
    setLocalZoom(prev => ({
      scope: localScopeKey,
      timeX: prev.scope === localScopeKey ? prev.timeX : null,
      timeY: prev.scope === localScopeKey ? prev.timeY : null,
      zp: fn(prev.scope === localScopeKey ? prev.zp : 1.35),
    }))
  const resetLocalZoom = () => setLocalZoom({ scope: localScopeKey, timeX: null, timeY: null, zp: 1.35 })
  const dragRef = useRef<{
    kind: string
    startX: number
    startY: number
    curX: number
    curY: number
    startXRange: RangePair
    startYRange: RangePair
    markerId?: number
  } | null>(null)
  const [dragVisualTick, setDragVisualTick] = useState(0)

  const activeYRange = yRange ?? defaultYRangeForView(view, schemes, magScale, phaseWrapped, phaseUnit, delayUnit)

  const pad = view === 'magnitude_phase' ? PAD_DUAL : PAD
  const passband = bands.find(b => b.kind === 'passband' && b.f_start_hz === 0)
  const showSweptSineData = showSweptSine && primary?.analysis.swept_sine
  const fullView = freqXRange.min === fullFreqXRange.min && freqXRange.max === fullFreqXRange.max && !yRange

  // Observe canvas resize
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSizeTick(t => t + 1))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const zeroPhaseUnavailable = view === 'zero_phase' && primary && !primary.analysis.zero_phase?.available

  // Main render effect
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !primary) return
    const rect = canvas.getBoundingClientRect()
    const w = Math.max(240, Math.round(rect.width))
    const h = Math.max(140, Math.round(rect.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    const cInk = '#191a18'
    const cMuted = '#767870'
    const cGrid = '#f0efe9'
    const cBorder = '#e5e4de'
    const cBlue = '#256b89'
    const cWarn = '#b7771e'
    const cErr = '#c44314'
    const monoFont = '11px "Geist Mono", ui-monospace, Consolas, monospace'

    // ==================== ZERO-POLE VIEW ====================
    if (view === 'zero_pole') {
      const zp = primary.analysis.zero_pole
      if (!zp) return
      const pw = w - pad.left - pad.right
      const ph = h - pad.top - pad.bottom
      const cx = pad.left + pw / 2
      const cy = pad.top + ph / 2
      const radiusPx = Math.min(pw, ph) * 0.44
      const lim = zpZoom
      const xOf = (re: number) => cx + (re / lim) * radiusPx
      const yOf = (im: number) => cy - (im / lim) * radiusPx

      // Axes & Grid
      ctx.strokeStyle = cGrid
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(pad.left, cy)
      ctx.lineTo(pad.left + pw, cy)
      ctx.moveTo(cx, pad.top)
      ctx.lineTo(cx, pad.top + ph)
      ctx.stroke()

      // Unit circle
      ctx.save()
      ctx.strokeStyle = '#b9b8b0'
      ctx.setLineDash([4, 3])
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.arc(cx, cy, radiusPx / lim, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()

      // Labels
      ctx.font = monoFont
      ctx.fillStyle = cMuted
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillText('Im(z)', cx + 5, pad.top + 2)
      ctx.textAlign = 'right'
      ctx.textBaseline = 'bottom'
      ctx.fillText('Re(z)', pad.left + pw - 4, cy - 4)
      ctx.fillText(`r = 1`, cx + radiusPx / lim + 28, cy + 14)

      ctx.save()
      ctx.beginPath()
      ctx.rect(pad.left, pad.top, pw, ph)
      ctx.clip()

      // Plot visible schemes' zeros & poles
      for (const sc of schemes) {
        if (!sc.visible || !sc.analysis.zero_pole) continue
        const sZp = sc.analysis.zero_pole
        ctx.strokeStyle = sc.color
        ctx.lineWidth = sc.isPrimary ? 1.8 : 1.3
        for (const z of sZp.zeros) {
          const x = xOf(z.real)
          const y = yOf(z.imag)
          ctx.beginPath()
          ctx.arc(x, y, 4.5, 0, Math.PI * 2)
          ctx.stroke()
          if (z.multiplicity > 1) {
            ctx.fillStyle = sc.color
            ctx.textAlign = 'left'
            ctx.textBaseline = 'bottom'
            ctx.fillText(`×${z.multiplicity}`, x + 5, y - 3)
          }
        }
        for (const p of sZp.poles) {
          const x = xOf(p.real)
          const y = yOf(p.imag)
          const r = 4.5
          ctx.beginPath()
          ctx.moveTo(x - r, y - r)
          ctx.lineTo(x + r, y + r)
          ctx.moveTo(x - r, y + r)
          ctx.lineTo(x + r, y - r)
          ctx.stroke()
          if (p.multiplicity > 1) {
            ctx.fillStyle = sc.color
            ctx.textAlign = 'left'
            ctx.textBaseline = 'top'
            ctx.fillText(`×${p.multiplicity}`, x + 5, y + 3)
          }
        }
      }
      ctx.restore()

      ctx.strokeStyle = cBorder
      ctx.strokeRect(pad.left, pad.top, pw, ph)
      return
    }

    // ==================== IMPULSE / STEP VIEW ====================
    if (view === 'impulse' || view === 'step') {
      const block = view === 'impulse' ? primary.analysis.impulse : primary.analysis.step
      if (!block || !block.n.length) return
      const pw = w - pad.left - pad.right
      const ph = h - pad.top - pad.bottom

      let maxN = 1
      let yLo = Infinity
      let yHi = -Infinity
      for (const sc of schemes) {
        if (!sc.visible) continue
        const b = view === 'impulse' ? sc.analysis.impulse : sc.analysis.step
        if (!b) continue
        if (b.n.length > maxN) maxN = b.n.length
        const seriesList =
          timeComplexMode === 'mag' && b.is_complex
            ? [b.magnitude]
            : b.is_complex
              ? [b.real, b.imag]
              : [b.real]
        for (const arr of seriesList) {
          for (const v of arr) {
            if (v !== null && Number.isFinite(v)) {
              if (v < yLo) yLo = v
              if (v > yHi) yHi = v
            }
          }
        }
      }
      if (!Number.isFinite(yLo) || !Number.isFinite(yHi) || yHi <= yLo) {
        yLo = -1
        yHi = 1
      }
      const yPad = (yHi - yLo) * 0.12
      const xRange = timeXZoom ?? { min: 0, max: Math.max(1, maxN - 1) }
      const yR = timeYZoom ?? { min: yLo - yPad, max: yHi + yPad }
      const xOf = (n: number) => pad.left + ((n - xRange.min) / Math.max(1e-9, xRange.max - xRange.min)) * pw
      const yOf = (y: number) => pad.top + ((yR.max - y) / Math.max(1e-9, yR.max - yR.min)) * ph

      ctx.font = monoFont
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      for (const yt of niceTicks(yR.min, yR.max, 5)) {
        const y = yOf(yt)
        if (y < pad.top - 1 || y > pad.top + ph + 1) continue
        ctx.strokeStyle = yt === 0 ? '#d8d7cf' : cGrid
        ctx.beginPath()
        ctx.moveTo(pad.left, y)
        ctx.lineTo(pad.left + pw, y)
        ctx.stroke()
        ctx.fillStyle = cMuted
        ctx.fillText(fmtTick(yt, yR.max - yR.min), pad.left - 6, y)
      }
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      for (const xt of niceTicks(xRange.min, xRange.max, 7)) {
        const x = xOf(xt)
        if (x < pad.left - 1 || x > pad.left + pw + 1) continue
        ctx.strokeStyle = cGrid
        ctx.beginPath()
        ctx.moveTo(x, pad.top)
        ctx.lineTo(x, pad.top + ph)
        ctx.stroke()
        ctx.fillStyle = cMuted
        ctx.fillText(String(Math.round(xt)), x, pad.top + ph + 6)
      }

      ctx.save()
      ctx.beginPath()
      ctx.rect(pad.left, pad.top, pw, ph)
      ctx.clip()

      const yZero = Math.max(pad.top, Math.min(pad.top + ph, yOf(0)))
      for (const sc of schemes) {
        if (!sc.visible) continue
        const b = view === 'impulse' ? sc.analysis.impulse : sc.analysis.step
        if (!b) continue
        const drawSeries = (vals: Array<number | null>, dashed: boolean) => {
          ctx.save()
          ctx.strokeStyle = sc.color
          ctx.fillStyle = sc.color
          ctx.lineWidth = sc.isPrimary ? 1.8 : 1.3
          if (dashed) ctx.setLineDash([4, 3])
          if (view === 'impulse' && b.n.length <= 140 && !dashed) {
            for (let i = 0; i < b.n.length; i++) {
              const n = b.n[i]
              const v = vals[i]
              if (n < xRange.min - 1 || n > xRange.max + 1 || v === null) continue
              const x = xOf(n)
              const y = yOf(v)
              ctx.beginPath()
              ctx.moveTo(x, yZero)
              ctx.lineTo(x, y)
              ctx.stroke()
              ctx.beginPath()
              ctx.arc(x, y, 2.4, 0, Math.PI * 2)
              ctx.fill()
            }
          } else {
            ctx.beginPath()
            let down = false
            for (let i = 0; i < b.n.length; i++) {
              const n = b.n[i]
              const v = vals[i]
              if (n < xRange.min - 1 || n > xRange.max + 1 || v === null) {
                down = false
                continue
              }
              const x = xOf(n)
              const y = yOf(v)
              if (!down) {
                ctx.moveTo(x, y)
                down = true
              } else ctx.lineTo(x, y)
            }
            ctx.stroke()
          }
          ctx.restore()
        }

        if (b.is_complex && timeComplexMode === 'mag') {
          drawSeries(b.magnitude, false)
        } else {
          drawSeries(b.real, false)
          if (b.is_complex) drawSeries(b.imag, true)
        }
      }
      ctx.restore()

      ctx.strokeStyle = cBorder
      ctx.strokeRect(pad.left, pad.top, pw, ph)
      return
    }

    // ==================== FREQUENCY-DOMAIN VIEWS ====================
    if (zeroPhaseUnavailable) {
      ctx.fillStyle = cMuted
      ctx.font = '13px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(
        primary.analysis.zero_phase?.reason || '当前滤波器结构无明确零相位补偿定义。',
        w / 2,
        h / 2,
      )
      return
    }

    const pw = w - pad.left - pad.right
    const ph = h - pad.top - pad.bottom
    const xMin = freqXRange.min
    const xMax = freqXRange.max
    const yMin = activeYRange.min
    const yMax = activeYRange.max
    const xOf = (x: number) => pad.left + ((x - xMin) / Math.max(1e-12, xMax - xMin)) * pw
    const yOf = (y: number) => pad.top + ((yMax - y) / Math.max(1e-12, yMax - yMin)) * ph

    // Band shading (passband / stopband)
    ctx.save()
    ctx.beginPath()
    ctx.rect(pad.left, pad.top, pw, ph)
    ctx.clip()

    if (showMask && bands.length > 0 && primary.record.filter.fs_hz) {
      const fsHz = primary.record.filter.fs_hz
      const toDisp = (hz: number) => (normalizedAxis ? (2 * hz) / fsHz : hz / FREQ_UNIT_SCALE[freqUnit])
      for (const b of bands) {
        const x1 = xOf(toDisp(b.f_start_hz))
        const x2 = xOf(toDisp(b.f_end_hz))
        ctx.fillStyle = b.kind === 'passband' ? 'rgba(41, 116, 84, 0.045)' : 'rgba(196, 67, 20, 0.04)'
        ctx.fillRect(Math.min(x1, x2), pad.top, Math.abs(x2 - x1), ph)
      }
    }
    ctx.restore()

    // Grid & ticks
    ctx.font = monoFont
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    for (const yt of niceTicks(yMin, yMax, h > 220 ? 6 : 4)) {
      const y = yOf(yt)
      if (y < pad.top - 1 || y > pad.top + ph + 1) continue
      ctx.strokeStyle = yt === 0 ? '#d8d7cf' : cGrid
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(pad.left, y)
      ctx.lineTo(pad.left + pw, y)
      ctx.stroke()
      ctx.fillStyle = cMuted
      ctx.fillText(fmtTick(yt, yMax - yMin), pad.left - 6, y)
    }

    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    for (const xt of niceTicks(xMin, xMax, 7)) {
      const x = xOf(xt)
      if (x < pad.left - 1 || x > pad.left + pw + 1) continue
      ctx.strokeStyle = cGrid
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x, pad.top)
      ctx.lineTo(x, pad.top + ph)
      ctx.stroke()
      ctx.fillStyle = cMuted
      ctx.fillText(fmtTick(xt, xMax - xMin), x, pad.top + ph + 6)
    }

    // Right Y-axis for dual magnitude + phase view
    let phaseYMin = -190
    let phaseYMax = 190
    if (view === 'magnitude_phase') {
      const rRange = defaultYRangeForView('phase', schemes, magScale, phaseWrapped, phaseUnit, delayUnit)
      phaseYMin = rRange.min
      phaseYMax = rRange.max
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      for (const rt of niceTicks(phaseYMin, phaseYMax, 5)) {
        const y = pad.top + ((phaseYMax - rt) / Math.max(1e-9, phaseYMax - phaseYMin)) * ph
        if (y < pad.top - 1 || y > pad.top + ph + 1) continue
        ctx.fillStyle = '#0f766e'
        ctx.fillText(fmtTick(rt, phaseYMax - phaseYMin), pad.left + pw + 6, y)
      }
    }

    // Clip curves inside plot area
    ctx.save()
    ctx.beginPath()
    ctx.rect(pad.left, pad.top, pw, ph)
    ctx.clip()

    // Spec mask lines on Magnitude (dB)
    if (showMask && (view === 'magnitude' || view === 'magnitude_phase') && magScale === 'db' && primary.record.filter.fs_hz) {
      const fsHz = primary.record.filter.fs_hz
      const toDisp = (hz: number) => (normalizedAxis ? (2 * hz) / fsHz : hz / FREQ_UNIT_SCALE[freqUnit])
      ctx.save()
      ctx.setLineDash([4, 3])
      ctx.lineWidth = 1.25
      if (astopTargetDb !== null) {
        const ySb = yOf(-astopTargetDb)
        ctx.strokeStyle = cErr
        ctx.fillStyle = cErr
        ctx.font = monoFont
        ctx.textAlign = 'right'
        ctx.textBaseline = 'bottom'
        let labeled = false
        for (const b of bands) {
          if (b.kind !== 'stopband') continue
          const sx1 = xOf(toDisp(b.f_start_hz))
          const sx2 = xOf(toDisp(b.f_end_hz))
          ctx.beginPath()
          ctx.moveTo(sx1, ySb)
          ctx.lineTo(sx2, ySb)
          ctx.stroke()
          if (!labeled && ySb >= pad.top + 14 && ySb <= pad.top + ph - 4) {
            const lx = Math.min(pad.left + pw - 6, Math.max(sx1, sx2) - 4)
            if (lx > pad.left + 60) {
              ctx.fillText(`−${astopTargetDb} dB 目标线`, lx, ySb - 3)
              labeled = true
            }
          }
        }
      }
      if (apassTargetDb !== null && yMax - yMin <= 3.0) {
        // Only draw 0 dB ± Apass/2 visual reference when user explicitly zooms into passband ripple range
        ctx.strokeStyle = cWarn
        for (const b of bands) {
          if (b.kind !== 'passband') continue
          for (const lvl of [apassTargetDb / 2, -apassTargetDb / 2]) {
            const yl = yOf(lvl)
            ctx.beginPath()
            ctx.moveTo(xOf(toDisp(b.f_start_hz)), yl)
            ctx.lineTo(xOf(toDisp(b.f_end_hz)), yl)
            ctx.stroke()
          }
        }
      }
      ctx.restore()
    }

    // Draw each visible scheme
    const N_DYNAMIC = 641
    for (const sc of schemes) {
      if (!sc.visible) continue
      const flt = sc.record.filter
      const ana = sc.analysis

      // Decide whether we can evaluate dynamically (exact at any zoom!) vs use backend array
      const useDynamic =
        view === 'magnitude' ||
        view === 'group_delay' ||
        (view === 'phase' && phaseWrapped) ||
        view === 'magnitude_phase'

      if (useDynamic) {
        ctx.save()
        ctx.strokeStyle = sc.color
        ctx.lineWidth = sc.isPrimary ? 1.5 : 1.25
        ctx.beginPath()
        let down = false
        for (let i = 0; i < N_DYNAMIC; i++) {
          const xVal = xMin + (i / (N_DYNAMIC - 1)) * (xMax - xMin)
          const wRad = displayFreqToOmega(xVal, flt.fs_hz, normalizedAxis, freqUnit, freqRange)
          if (wRad === null) {
            down = false
            continue
          }
          const ev = evaluateFilterAtOmega(flt, wRad)
          let yVal: number | null = null
          if (view === 'magnitude' || view === 'magnitude_phase') {
            yVal = magScale === 'db' ? ev.magDb : magScale === 'linear' ? ev.magLinear : ev.magSquared
          } else if (view === 'phase') {
            yVal = phaseUnit === 'deg' ? ev.phaseWrappedDeg : ev.phaseWrappedRad
          } else if (view === 'group_delay') {
            yVal = ev.gdValid ? (delayUnit === 'ns' && ev.gdNs !== null ? ev.gdNs : ev.gdSamples) : null
          }
          if (yVal === null || !Number.isFinite(yVal)) {
            down = false
            continue
          }
          const px = xOf(xVal)
          const py = yOf(Math.max(yMin - 500, Math.min(yMax + 500, yVal)))
          if (!down) {
            ctx.moveTo(px, py)
            down = true
          } else ctx.lineTo(px, py)
        }
        ctx.stroke()
        ctx.restore()

        // Secondary dashed phase curve for magnitude_phase
        if (view === 'magnitude_phase' && ana.frequency_axis && ana.phase) {
          const xs = normalizedAxis
            ? ana.frequency_axis.freqs_norm
            : (ana.frequency_axis.freqs_hz ?? []).map(f => f / FREQ_UNIT_SCALE[freqUnit])
          const ys = phaseWrapped
            ? phaseUnit === 'deg'
              ? ana.phase.wrapped_deg
              : ana.phase.wrapped_rad
            : phaseUnit === 'deg'
              ? ana.phase.unwrapped_deg
              : ana.phase.unwrapped_rad
          if (xs.length === ys.length) {
            ctx.save()
            ctx.strokeStyle = sc.isPrimary ? '#0f766e' : sc.color
            ctx.globalAlpha = sc.isPrimary ? 0.85 : 0.55
            ctx.lineWidth = 1.35
            ctx.setLineDash([4, 3])
            ctx.beginPath()
            let down2 = false
            for (let i = 0; i < xs.length; i++) {
              const xv = xs[i]
              const yv = ys[i]
              if (xv < xMin || xv > xMax || yv === null || !Number.isFinite(yv)) {
                down2 = false
                continue
              }
              const px = xOf(xv)
              const py = pad.top + ((phaseYMax - yv) / Math.max(1e-9, phaseYMax - phaseYMin)) * ph
              if (!down2) {
                ctx.moveTo(px, py)
                down2 = true
              } else ctx.lineTo(px, py)
            }
            ctx.stroke()
            ctx.restore()
          }
        }
      } else if (ana.frequency_axis) {
        // Backend-array curves: unwrapped phase, zero_phase, phase_delay
        const xs = normalizedAxis
          ? ana.frequency_axis.freqs_norm
          : (ana.frequency_axis.freqs_hz ?? []).map(f => f / FREQ_UNIT_SCALE[freqUnit])
        let ys: Array<number | null> | null | undefined = null
        if (view === 'phase') {
          ys = phaseUnit === 'deg' ? ana.phase?.unwrapped_deg : ana.phase?.unwrapped_rad
        } else if (view === 'zero_phase') {
          ys = ana.zero_phase?.available ? ana.zero_phase.amplitude : null
        } else if (view === 'phase_delay') {
          ys = delayUnit === 'ns' && ana.phase_delay?.ns ? ana.phase_delay.ns : ana.phase_delay?.samples
        }
        if (ys && xs.length === ys.length) {
          ctx.save()
          ctx.strokeStyle = sc.color
          ctx.lineWidth = sc.isPrimary ? 1.5 : 1.25
          ctx.beginPath()
          let down = false
          for (let i = 0; i < xs.length; i++) {
            const xv = xs[i]
            const yv = ys[i]
            if (xv < xMin || xv > xMax || yv === null || !Number.isFinite(yv)) {
              down = false
              continue
            }
            const px = xOf(xv)
            const py = yOf(Math.max(yMin - 500, Math.min(yMax + 500, yv)))
            if (!down) {
              ctx.moveTo(px, py)
              down = true
            } else ctx.lineTo(px, py)
          }
          ctx.stroke()
          ctx.restore()
        }
      }
    }

    // Swept-sine steady-state time-domain dots on Magnitude (dB)
    if (showSweptSine && (view === 'magnitude' || view === 'magnitude_phase') && magScale === 'db' && primary.analysis.swept_sine?.tones) {
      for (const t of primary.analysis.swept_sine.tones) {
        const xv = normalizedAxis
          ? t.freq_norm
          : t.freq_hz !== null
            ? t.freq_hz / FREQ_UNIT_SCALE[freqUnit]
            : null
        if (xv === null || t.mag_sim_db === null || xv < xMin || xv > xMax) continue
        const px = xOf(xv)
        const py = yOf(t.mag_sim_db)
        if (py < pad.top - 5 || py > pad.top + ph + 5) continue
        ctx.fillStyle = t.converged ? cWarn : cErr
        ctx.beginPath()
        ctx.arc(px, py, 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    // Markers (Data Tips) on Primary scheme with collision-avoidance boxes
    const markerPalette = ['#e04819', '#191a18', '#1b7a68', '#2f5ea8', '#b7771e']
    const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = []
    const overlapsAny = (x1: number, y1: number, x2: number, y2: number) =>
      placedBoxes.some(b => x1 < b.x2 + 3 && x2 + 3 > b.x1 && y1 < b.y2 + 3 && y2 + 3 > b.y1)

    markers.forEach((mk, idx) => {
      const xv = normalizedAxis
        ? mk.freqNorm
        : mk.freqHz !== null
          ? mk.freqHz / FREQ_UNIT_SCALE[freqUnit]
          : null
      if (xv === null || xv < xMin || xv > xMax) return
      const wRad = displayFreqToOmega(xv, primary.record.filter.fs_hz, normalizedAxis, freqUnit, freqRange)
      if (wRad === null) return
      const ev = evaluateFilterAtOmega(primary.record.filter, wRad)
      let yVal: number | null = null
      if (view === 'magnitude' || view === 'magnitude_phase') {
        yVal = magScale === 'db' ? ev.magDb : magScale === 'linear' ? ev.magLinear : ev.magSquared
      } else if (view === 'phase') {
        if (phaseWrapped) yVal = phaseUnit === 'deg' ? ev.phaseWrappedDeg : ev.phaseWrappedRad
        else if (primary.analysis.frequency_axis && primary.analysis.phase) {
          const xs = normalizedAxis
            ? primary.analysis.frequency_axis.freqs_norm
            : (primary.analysis.frequency_axis.freqs_hz ?? []).map(f => f / FREQ_UNIT_SCALE[freqUnit])
          const ys = phaseUnit === 'deg' ? primary.analysis.phase.unwrapped_deg : primary.analysis.phase.unwrapped_rad
          yVal = sampleBackendArray(xs, ys, xv)
        }
      } else if (view === 'group_delay') {
        yVal = ev.gdValid ? (delayUnit === 'ns' && ev.gdNs !== null ? ev.gdNs : ev.gdSamples) : null
      } else if (view === 'phase_delay' && primary.analysis.frequency_axis && primary.analysis.phase_delay) {
        const xs = normalizedAxis
          ? primary.analysis.frequency_axis.freqs_norm
          : (primary.analysis.frequency_axis.freqs_hz ?? []).map(f => f / FREQ_UNIT_SCALE[freqUnit])
        const ys = delayUnit === 'ns' && primary.analysis.phase_delay.ns ? primary.analysis.phase_delay.ns : primary.analysis.phase_delay.samples
        yVal = sampleBackendArray(xs, ys, xv)
      } else if (view === 'zero_phase' && primary.analysis.frequency_axis && primary.analysis.zero_phase?.amplitude) {
        const xs = normalizedAxis
          ? primary.analysis.frequency_axis.freqs_norm
          : (primary.analysis.frequency_axis.freqs_hz ?? []).map(f => f / FREQ_UNIT_SCALE[freqUnit])
        yVal = sampleBackendArray(xs, primary.analysis.zero_phase.amplitude, xv)
      }

      const col = markerPalette[idx % markerPalette.length]
      const px = xOf(xv)
      ctx.save()
      ctx.strokeStyle = col
      ctx.globalAlpha = 0.45
      ctx.setLineDash([2, 3])
      ctx.beginPath()
      ctx.moveTo(px, pad.top)
      ctx.lineTo(px, pad.top + ph)
      ctx.stroke()
      ctx.restore()

      if (yVal !== null && Number.isFinite(yVal)) {
        const py = yOf(yVal)
        if (py >= pad.top - 6 && py <= pad.top + ph + 6) {
          ctx.fillStyle = '#ffffff'
          ctx.strokeStyle = col
          ctx.lineWidth = 2.2
          ctx.beginPath()
          ctx.arc(px, py, 4.8, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()

          const unitTxt =
            view === 'magnitude' || view === 'magnitude_phase'
              ? magScale === 'db'
                ? 'dB'
                : ''
              : view === 'phase'
                ? phaseUnit === 'deg'
                  ? '°'
                  : 'rad'
                : view === 'group_delay' || view === 'phase_delay'
                  ? delayUnit === 'ns'
                    ? 'ns'
                    : 'samp'
                  : ''
          const txt = `${mk.label}: ${xv.toFixed(2)}${normalizedAxis ? 'π' : ''}, ${yVal.toFixed(2)}${unitTxt ? ' ' + unitTxt : ''}`
          ctx.font = monoFont
          const tw = ctx.measureText(txt).width + 10
          const th = 19

          const clampX = (x: number) => Math.max(pad.left + 3, Math.min(pad.left + pw - tw - 3, x))
          const clampY = (y: number) => Math.max(pad.top + 3, Math.min(pad.top + ph - th - 3, y))
          const candidates: Array<[number, number]> = [
            [clampX(px + 8), clampY(py - th - 6)],
            [clampX(px + 8), clampY(py + 8)],
            [clampX(px - tw - 8), clampY(py - th - 6)],
            [clampX(px - tw - 8), clampY(py + 8)],
            [clampX(px + 8), clampY(py - 2 * th - 10)],
            [clampX(px + 8), clampY(py + th + 12)],
            [clampX(px - tw - 8), clampY(py - 2 * th - 10)],
            [clampX(px - tw - 8), clampY(py + th + 12)],
          ]
          let [bx, by] = candidates[0]
          for (const [cx, cy] of candidates) {
            if (!overlapsAny(cx, cy, cx + tw, cy + th)) {
              bx = cx
              by = cy
              break
            }
          }
          placedBoxes.push({ x1: bx, y1: by, x2: bx + tw, y2: by + th })

          ctx.fillStyle = 'rgba(251, 250, 247, 0.96)'
          ctx.strokeStyle = col
          ctx.lineWidth = 1.05
          ctx.beginPath()
          ctx.roundRect(bx, by, tw, th, 4)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = cInk
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          ctx.fillText(txt, bx + 5, by + th / 2)
        }
      }
    })

    // Synced hover crosshair
    if (hoverFreqDisplay !== null && hoverFreqDisplay >= xMin && hoverFreqDisplay <= xMax && !dragRef.current) {
      const px = xOf(hoverFreqDisplay)
      ctx.save()
      ctx.strokeStyle = cInk
      ctx.globalAlpha = 0.3
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(px, pad.top)
      ctx.lineTo(px, pad.top + ph)
      ctx.stroke()
      ctx.restore()
    }

    // Active drag zoom selection box / X-band / Y-band
    const d = dragRef.current
    if (d && d.kind.startsWith('zoom_')) {
      const rx1 = d.kind === 'zoom_y' ? pad.left : Math.min(d.startX, d.curX)
      const rx2 = d.kind === 'zoom_y' ? pad.left + pw : Math.max(d.startX, d.curX)
      const ry1 = d.kind === 'zoom_x' ? pad.top : Math.min(d.startY, d.curY)
      const ry2 = d.kind === 'zoom_x' ? pad.top + ph : Math.max(d.startY, d.curY)
      ctx.save()
      ctx.fillStyle = 'rgba(25, 26, 24, 0.06)'
      ctx.fillRect(rx1, ry1, rx2 - rx1, ry2 - ry1)
      ctx.strokeStyle = cBlue
      ctx.lineWidth = 1.1
      ctx.setLineDash([4, 2])
      ctx.strokeRect(rx1, ry1, rx2 - rx1, ry2 - ry1)
      ctx.restore()
    }

    ctx.restore() // end clip

    // Outer frame & axis unit caption
    ctx.strokeStyle = cBorder
    ctx.lineWidth = 1
    ctx.strokeRect(pad.left, pad.top, pw, ph)
    ctx.fillStyle = cMuted
    ctx.font = '10px "Geist Mono", ui-monospace, Consolas, monospace'
    ctx.textAlign = 'right'
    ctx.textBaseline = 'bottom'
    ctx.fillText(normalizedAxis ? '×π rad/sample' : freqUnit, pad.left + pw, h - 2)
  }, [
    view, schemes, freqRange, normalizedAxis, freqUnit, showMask, showSweptSine,
    magScale, phaseWrapped, phaseUnit, delayUnit, timeComplexMode,
    freqXRange, activeYRange, markers, hoverFreqDisplay, bands, astopTargetDb, apassTargetDb,
    sizeTick, dragVisualTick, timeXZoom, timeYZoom, zpZoom, zeroPhaseUnavailable, primary, pad,
  ])

  // Pointer helpers for MATLAB zoom / pan / markers
  function hitTestMarker(px: number, py: number, rect: DOMRect): MarkerPoint | null {
    if (!isFreqView || !primary) return null
    const pw = rect.width - pad.left - pad.right
    const ph = rect.height - pad.top - pad.bottom
    const xOf = (x: number) => pad.left + ((x - freqXRange.min) / Math.max(1e-12, freqXRange.max - freqXRange.min)) * pw
    const yOf = (y: number) => pad.top + ((activeYRange.max - y) / Math.max(1e-12, activeYRange.max - activeYRange.min)) * ph
    for (let i = markers.length - 1; i >= 0; i--) {
      const mk = markers[i]
      const xv = normalizedAxis ? mk.freqNorm : mk.freqHz !== null ? mk.freqHz / FREQ_UNIT_SCALE[freqUnit] : null
      if (xv === null || xv < freqXRange.min || xv > freqXRange.max) continue
      const wRad = displayFreqToOmega(xv, primary.record.filter.fs_hz, normalizedAxis, freqUnit, freqRange)
      if (wRad === null) continue
      const ev = evaluateFilterAtOmega(primary.record.filter, wRad)
      let yv: number | null = null
      if (view === 'magnitude' || view === 'magnitude_phase') {
        yv = magScale === 'db' ? ev.magDb : magScale === 'linear' ? ev.magLinear : ev.magSquared
      } else if (view === 'group_delay') {
        yv = ev.gdValid ? (delayUnit === 'ns' && ev.gdNs !== null ? ev.gdNs : ev.gdSamples) : null
      } else if (view === 'phase') {
        yv = phaseUnit === 'deg' ? ev.phaseWrappedDeg : ev.phaseWrappedRad
      }
      if (yv === null) continue
      if (Math.hypot(px - xOf(xv), py - yOf(yv)) <= 11) return mk
    }
    return null
  }

  function handleMouseDown(e: React.MouseEvent<HTMLCanvasElement>) {
    if (e.button !== 0 || !isFreqView || zeroPhaseUnavailable) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const pw = rect.width - pad.left - pad.right
    const ph = rect.height - pad.top - pad.bottom
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    if (px < pad.left || px > pad.left + pw || py < pad.top || py > pad.top + ph) return

    const hit = hitTestMarker(px, py, rect)
    if (hit) {
      dragRef.current = {
        kind: 'move_marker',
        startX: px,
        startY: py,
        curX: px,
        curY: py,
        startXRange: { ...freqXRange },
        startYRange: { ...activeYRange },
        markerId: hit.id,
      }
      return
    }

    if (tool === 'marker') {
      const fDisp = freqXRange.min + ((px - pad.left) / pw) * (freqXRange.max - freqXRange.min)
      onAddMarker(fDisp, '曲线拾取')
      return
    }

    dragRef.current = {
      kind: tool,
      startX: px,
      startY: py,
      curX: px,
      curY: py,
      startXRange: { ...freqXRange },
      startYRange: { ...activeYRange },
    }
  }

  function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!isFreqView || zeroPhaseUnavailable) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const pw = rect.width - pad.left - pad.right
    const ph = rect.height - pad.top - pad.bottom
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top

    const d = dragRef.current
    if (d) {
      d.curX = Math.max(pad.left, Math.min(pad.left + pw, px))
      d.curY = Math.max(pad.top, Math.min(pad.top + ph, py))
      if (d.kind === 'move_marker' && d.markerId !== undefined) {
        const fDisp = freqXRange.min + ((d.curX - pad.left) / pw) * (freqXRange.max - freqXRange.min)
        onMoveMarker(d.markerId, Math.max(fullFreqXRange.min, Math.min(fullFreqXRange.max, fDisp)))
        return
      }
      if (d.kind === 'pan') {
        const dxFrac = (px - d.startX) / pw
        const dyFrac = (py - d.startY) / ph
        const xSpan = d.startXRange.max - d.startXRange.min
        let nxMin = d.startXRange.min - dxFrac * xSpan
        let nxMax = d.startXRange.max - dxFrac * xSpan
        if (nxMin < fullFreqXRange.min) {
          nxMax += fullFreqXRange.min - nxMin
          nxMin = fullFreqXRange.min
        }
        if (nxMax > fullFreqXRange.max) {
          nxMin -= nxMax - fullFreqXRange.max
          nxMax = fullFreqXRange.max
        }
        onChangeFreqXRange({ min: Math.max(fullFreqXRange.min, nxMin), max: Math.min(fullFreqXRange.max, nxMax) }, false)
        const ySpan = d.startYRange.max - d.startYRange.min
        onChangeYRange({ min: d.startYRange.min + dyFrac * ySpan, max: d.startYRange.max + dyFrac * ySpan }, false)
        return
      }
      setDragVisualTick(t => t + 1)
      return
    }

    if (px >= pad.left && px <= pad.left + pw && py >= pad.top && py <= pad.top + ph) {
      const fDisp = freqXRange.min + ((px - pad.left) / pw) * (freqXRange.max - freqXRange.min)
      onHoverFreqDisplay(fDisp)
    } else if (hoverFreqDisplay !== null) {
      onHoverFreqDisplay(null)
    }
  }

  function finishDrag() {
    const d = dragRef.current
    if (!d) return
    dragRef.current = null
    setDragVisualTick(t => t + 1)

    if (d.kind === 'move_marker' || d.kind === 'pan') return
    if (!d.kind.startsWith('zoom_')) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const pw = rect.width - pad.left - pad.right
    const ph = rect.height - pad.top - pad.bottom
    const dx = Math.abs(d.curX - d.startX)
    const dy = Math.abs(d.curY - d.startY)
    const doX = d.kind === 'zoom_xy' || d.kind === 'zoom_x'
    const doY = d.kind === 'zoom_xy' || d.kind === 'zoom_y'
    if ((doX && dx < 6 && !doY) || (doY && dy < 6 && !doX) || (doX && doY && dx < 6 && dy < 6)) return

    if (doX && dx >= 6) {
      const x1 = Math.min(d.startX, d.curX)
      const x2 = Math.max(d.startX, d.curX)
      const nf1 = freqXRange.min + ((x1 - pad.left) / pw) * (freqXRange.max - freqXRange.min)
      const nf2 = freqXRange.min + ((x2 - pad.left) / pw) * (freqXRange.max - freqXRange.min)
      if (nf2 - nf1 > 1e-6) {
        onChangeFreqXRange({ min: Math.max(fullFreqXRange.min, nf1), max: Math.min(fullFreqXRange.max, nf2) }, true)
      }
    }
    if (doY && dy >= 6) {
      const y1 = Math.min(d.startY, d.curY)
      const y2 = Math.max(d.startY, d.curY)
      const nvTop = activeYRange.max - ((y1 - pad.top) / ph) * (activeYRange.max - activeYRange.min)
      const nvBot = activeYRange.max - ((y2 - pad.top) / ph) * (activeYRange.max - activeYRange.min)
      if (nvTop - nvBot > 1e-6) {
        onChangeYRange({ min: nvBot, max: nvTop }, true)
      }
    }
  }

  function handleDoubleClick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!isFreqView || zeroPhaseUnavailable) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const pw = rect.width - pad.left - pad.right
    const ph = rect.height - pad.top - pad.bottom
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    if (px < pad.left || px > pad.left + pw || py < pad.top || py > pad.top + ph) return
    const fDisp = freqXRange.min + ((px - pad.left) / pw) * (freqXRange.max - freqXRange.min)
    onAddMarker(fDisp, '曲线拾取')
  }

  function handleWheelNative(e: WheelEvent) {
    e.preventDefault()
    const factor = e.deltaY < 0 ? 0.8 : 1.25
    if (view === 'zero_pole') {
      setZpZoom(z => Math.max(0.2, Math.min(5, z * factor)))
      return
    }
    if (!isFreqView) {
      // Independent time-domain zoom
      const block = view === 'impulse' ? primary?.analysis.impulse : primary?.analysis.step
      if (!block) return
      const fullMax = Math.max(1, block.n.length - 1)
      const cur = timeXZoom ?? { min: 0, max: fullMax }
      const mid = (cur.min + cur.max) / 2
      const half = Math.max(2, Math.min(fullMax / 2, ((cur.max - cur.min) * factor) / 2))
      setTimeXZoom({ min: Math.max(0, mid - half), max: Math.min(fullMax, mid + half) })
      return
    }
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const pw = rect.width - pad.left - pad.right
    const ph = rect.height - pad.top - pad.bottom
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top

    const overY = px < pad.left && py >= pad.top && py <= pad.top + ph
    const overX = py > pad.top + ph && px >= pad.left && px <= pad.left + pw
    let doX = true
    let doY = true
    if (overY || e.shiftKey || tool === 'zoom_y') {
      doX = false
      doY = true
    } else if (overX || e.ctrlKey || e.altKey || tool === 'zoom_x') {
      doX = true
      doY = false
    }

    if (doX) {
      const anchorFrac = Math.max(0, Math.min(1, (px - pad.left) / pw))
      const anchor = freqXRange.min + anchorFrac * (freqXRange.max - freqXRange.min)
      const fullSpan = fullFreqXRange.max - fullFreqXRange.min
      const newSpan = Math.max(fullSpan * 1e-5, Math.min(fullSpan, (freqXRange.max - freqXRange.min) * factor))
      let nxMin = anchor - anchorFrac * newSpan
      let nxMax = anchor + (1 - anchorFrac) * newSpan
      if (nxMin < fullFreqXRange.min) {
        nxMax += fullFreqXRange.min - nxMin
        nxMin = fullFreqXRange.min
      }
      if (nxMax > fullFreqXRange.max) {
        nxMin -= nxMax - fullFreqXRange.max
        nxMax = fullFreqXRange.max
      }
      onChangeFreqXRange({ min: Math.max(fullFreqXRange.min, nxMin), max: Math.min(fullFreqXRange.max, nxMax) }, true)
    }
    if (doY) {
      const anchorFrac = Math.max(0, Math.min(1, (py - pad.top) / ph))
      const anchor = activeYRange.max - anchorFrac * (activeYRange.max - activeYRange.min)
      const newSpan = Math.max(1e-4, Math.min(500, (activeYRange.max - activeYRange.min) * factor))
      onChangeYRange({ min: anchor - (1 - anchorFrac) * newSpan, max: anchor + anchorFrac * newSpan }, true)
    }
  }

  // Attach non-passive wheel listener so preventDefault works cleanly without console warnings
  const wheelHandlerRef = useRef(handleWheelNative)
  useEffect(() => {
    wheelHandlerRef.current = handleWheelNative
  })
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const listener = (ev: WheelEvent) => wheelHandlerRef.current(ev)
    el.addEventListener('wheel', listener, { passive: false })
    return () => el.removeEventListener('wheel', listener)
  }, [])

  const cursorStyle = !isFreqView
    ? 'default'
    : tool === 'zoom_xy'
      ? 'crosshair'
      : tool === 'zoom_x'
        ? 'ew-resize'
        : tool === 'zoom_y'
          ? 'ns-resize'
          : tool === 'pan'
            ? 'grab'
            : 'cell'

  // Contextual subtitle badge for this panel
  const subNote =
    view === 'zero_pole' && primary?.analysis.zero_pole
      ? `最大极点半径 ${primary.analysis.zero_pole.max_pole_radius.toFixed(5)} · ${primary.analysis.zero_pole.is_stable ? '稳定' : '不稳定'}`
      : (view === 'impulse' || view === 'step') && primary?.analysis[view]
        ? `长度 ${primary.analysis[view]!.truncation_length} 样点${primary.analysis[view]!.is_truncated ? '（已截取）' : ''}`
        : view === 'phase_delay'
          ? '直流处留空 · 响应零点断线'
          : view === 'group_delay'
            ? `单位：${delayUnit === 'ns' && primary?.record.filter.fs_hz ? 'ns' : 'samples'}`
            : view === 'magnitude'
              ? `量纲：${magScale === 'db' ? 'dB' : magScale === 'linear' ? '线性 |H|' : '|H|²'}`
              : ''

  return (
    <div className="fv-panel">
      <div className="fv-panel-head">
        <div className="fv-panel-title">
          <select
            aria-label={`面板 ${props.panelIndex + 1} 分析视图`}
            value={view}
            onChange={e => onChangeView(e.target.value as AnalysisView)}
          >
            {(Object.keys(VIEW_LABELS) as AnalysisView[]).map(k => (
              <option key={k} value={k}>
                {VIEW_LABELS[k]}
              </option>
            ))}
          </select>
          {subNote && <span className="fv-panel-note">{subNote}</span>}
        </div>
        <div className="fv-panel-actions">
          {((isFreqView && yRange) || (!isFreqView && (timeXZoom || timeYZoom || zpZoom !== 1.35))) && (
            <button
              type="button"
              className="fv-mini-btn"
              title="重置本图纵轴"
              onClick={() => {
                if (isFreqView) onChangeYRange(undefined, true)
                else resetLocalZoom()
              }}
            >
              <RotateCcw size={13} />
            </button>
          )}
          <button
            type="button"
            className="fv-mini-btn"
            title={maximized ? '还原布局' : '最大化此图'}
            onClick={onToggleMaximize}
          >
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      {view === 'zero_pole' && primary?.analysis.zero_pole?.numerical_sensitivity_warning && (
        <div className="fv-inline-warn">{primary.analysis.zero_pole.warnings[0]}</div>
      )}

      <div className="fv-plot">
        <canvas
          ref={canvasRef}
          className="fv-canvas"
          style={{ cursor: cursorStyle }}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={finishDrag}
          onMouseLeave={() => {
            finishDrag()
            if (hoverFreqDisplay !== null) onHoverFreqDisplay(null)
          }}
          onDoubleClick={handleDoubleClick}
        />
        {props.showInset && fullView && view === 'magnitude' && magScale === 'db' && !normalizedAxis &&
          passband && primary?.visible && schemes.length === 1 && !markers.length && tool !== 'marker' && !showSweptSineData && (
            <PassbandInset analysis={primary.analysis} unit={freqUnit} edgeHz={passband.f_end_hz}
              color={primary.color} zoom={props.onPassbandZoom} close={props.onCloseInset}/>
          )}
      </div>
    </div>
  )
}
