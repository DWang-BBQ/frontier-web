import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ChevronDown,
  Rows2,
  Copy,
  Download,
  FilePlus2,
  Grid2x2,
  Hand,
  LoaderCircle,
  MapPin,
  MoveHorizontal,
  MoveVertical,
  Pin,
  RefreshCw,
  RotateCcw,
  Scan,
  SlidersHorizontal,
  Square,
  Undo2,
  Upload,
} from 'lucide-react'
import { saveFile } from '../reports'
import {
  cancelDesign,
  fetchCapabilities,
  fetchDesignById,
  FvtoolApiError,
  portable,
  postAnalyze,
  postDesign,
  postExport,
  postImport,
  postMeasure,
} from './api'
import { BottomDock } from './BottomDock'
import { FvtoolCanvas, type ChartScheme, type RangePair } from './FvtoolCanvas'
import { FvtoolEntry } from './FvtoolEntry'
import { ImportModal } from './ImportModal'
import { ParamPanel } from './ParamPanel'
import {
  buildDesignPayload,
  copyResultToModeA,
  createBaseDraft,
  draftFromRecord,
  editDesignDraft,
  evaluateFilterAtOmega,
  formatFreq,
  FREQ_UNIT_SCALE,
  FVTOOL_PRESETS,
  SCHEME_COLORS,
  type AnalysisResult,
  type AnalysisView,
  type BandSpec,
  type CapabilitiesResponse,
  type DelayUnit,
  type DesignRecord,
  type FrequencyRangeMode,
  type FvtoolDraft,
  type LayoutMode,
  type MagScale,
  type MarkerPoint,
  type PhaseUnit,
  type PinnedScheme,
  type ZoomToolMode,
} from './types'
import './fvtool.css'

interface FvtoolPageProps {
  studio: boolean
  onNavigate: (studio: boolean) => void
  initialTaps?: number
  copy: (value: string, message?: string) => void
  notify: (message: string) => void
}

type CalcStatus = 'idle' | 'computing' | 'updated' | 'dirty' | 'failed'

const DEFAULT_PANEL_VIEWS: Record<LayoutMode, AnalysisView[]> = {
  single: ['magnitude'],
  dual: ['magnitude', 'group_delay'],
  quad: ['magnitude', 'phase', 'group_delay', 'impulse'],
}

function fullRangeFor(
  freqRange: FrequencyRangeMode,
  normalizedAxis: boolean,
  fsHz: number | null,
  freqUnit: FvtoolDraft['fsUnit'],
): RangePair {
  if (normalizedAxis || !fsHz) {
    if (freqRange === 'centered') return { min: -1, max: 1 }
    if (freqRange === 'full') return { min: 0, max: 2 }
    return { min: 0, max: 1 }
  }
  const fsDisp = fsHz / FREQ_UNIT_SCALE[freqUnit]
  if (freqRange === 'centered') return { min: -fsDisp / 2, max: fsDisp / 2 }
  if (freqRange === 'full') return { min: 0, max: fsDisp }
  return { min: 0, max: fsDisp / 2 }
}

interface ZoomSnapshot {
  freqXRange: RangePair | null
  panelYRanges: Record<number, RangePair | undefined>
}

export function FvtoolPage({ studio, onNavigate, initialTaps, copy, notify }: FvtoolPageProps) {
  const [draft, setDraft] = useState<FvtoolDraft>(() => createBaseDraft())

  // Backend connectivity & capability state
  const [online, setOnline] = useState(false)
  const [checking, setChecking] = useState(!portable)
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null)

  // Calculation & immutable snapshot state
  const [status, setStatus] = useState<CalcStatus>('idle')
  const [currentRecord, setCurrentRecord] = useState<DesignRecord | null>(null)
  const [currentAnalysis, setCurrentAnalysis] = useState<AnalysisResult | null>(null)
  const [currentVisible, setCurrentVisible] = useState(true)
  const [pinned, setPinned] = useState<PinnedScheme[]>([])
  const [errorField, setErrorField] = useState<string | undefined>()
  const [errorMessage, setErrorMessage] = useState<string>('')
  const [activeRequestId, setActiveRequestId] = useState<string>('')

  // Layout & panel chrome state
  const [paramsCollapsed, setParamsCollapsed] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [dockCollapsed, setDockCollapsed] = useState(false)
  const [dockHeight, setDockHeight] = useState<number>()
  const [importOpen, setImportOpen] = useState(false)
  const [remeasureBusy, setRemeasureBusy] = useState(false)
  const [sweptBusy, setSweptBusy] = useState(false)

  // Chart layout & MATLAB interactive toolbar state
  const [layout, setLayout] = useState<LayoutMode>('single')
  const [panelViews, setPanelViews] = useState<AnalysisView[]>(['magnitude', 'group_delay', 'phase', 'impulse'])
  const [maximizedPanel, setMaximizedPanel] = useState<number | null>(null)
  const [tool, setTool] = useState<ZoomToolMode>('zoom_xy')
  const [freqRange, setFreqRange] = useState<FrequencyRangeMode>('single_sided')
  const [normalizedAxis, setNormalizedAxis] = useState(false)
  const [displayPoints, setDisplayPoints] = useState<number>(2048)
  const [showMask, setShowMask] = useState(true)
  const [showInset, setShowInset] = useState(true)
  const [showSweptSine, setShowSweptSine] = useState(true)
  const [magScale, setMagScale] = useState<MagScale>('db')
  const [phaseWrapped, setPhaseWrapped] = useState(true)
  const [phaseUnit, setPhaseUnit] = useState<PhaseUnit>('deg')
  const [delayUnit, setDelayUnit] = useState<DelayUnit>('samples')
  const [timeComplexMode, setTimeComplexMode] = useState<'re_im' | 'mag'>('re_im')

  // Zoom state (shared frequency X-axis + per-panel independent Y-axes + undo stack)
  const [freqXRangeOverride, setFreqXRangeOverride] = useState<RangePair | null>(null)
  const [panelYRanges, setPanelYRanges] = useState<Record<number, RangePair | undefined>>({})
  const [zoomUndoStack, setZoomUndoStack] = useState<ZoomSnapshot[]>([])
  const [showAxisEditor, setShowAxisEditor] = useState(false)
  const [limXMin, setLimXMin] = useState('')
  const [limXMax, setLimXMax] = useState('')
  const [limYMin, setLimYMin] = useState('')
  const [limYMax, setLimYMax] = useState('')

  // Markers (Data Tips) + Hover state
  const [markers, setMarkers] = useState<MarkerPoint[]>([])
  const [deltaA, setDeltaA] = useState<number | null>(null)
  const [deltaB, setDeltaB] = useState<number | null>(null)
  const [hoverFreqDisplay, setHoverFreqDisplay] = useState<number | null>(null)
  const nextMarkerId = useRef(1)

  // Stale-response guards
  const designSeqRef = useRef(0)
  const analyzeSeqRef = useRef(0)

  const primaryFsHz = currentRecord?.filter.fs_hz ?? null
  const effectiveNormalized = normalizedAxis || primaryFsHz === null
  const fullFreqXRange = useMemo(
    () => fullRangeFor(freqRange, effectiveNormalized, primaryFsHz, draft.fsUnit),
    [freqRange, effectiveNormalized, primaryFsHz, draft.fsUnit],
  )
  const freqXRange = freqXRangeOverride ?? fullFreqXRange

  // Fetch capabilities whenever structure / coefficientType / response changes
  const refreshCapabilities = useCallback(
    async (struct = draft.structure, ctype = draft.coefficientType, resp = draft.response) => {
      if (portable) {
        setOnline(false)
        setChecking(false)
        return
      }
      try {
        const cap = await fetchCapabilities(struct, ctype, resp)
        setCapabilities(cap)
        setOnline(true)
      } catch {
        setOnline(false)
      } finally {
        setChecking(false)
      }
    },
    [draft.structure, draft.coefficientType, draft.response],
  )

  useEffect(() => {
    queueMicrotask(() => void refreshCapabilities(draft.structure, draft.coefficientType, draft.response))
  }, [draft.structure, draft.coefficientType, draft.response, refreshCapabilities])

  useEffect(() => {
    if (portable || online) return
    const timer = window.setInterval(() => {
      void refreshCapabilities(draft.structure, draft.coefficientType, draft.response)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [online, draft.structure, draft.coefficientType, draft.response, refreshCapabilities])

  // Close open <details class="fv-menu"> popovers on outside click or Escape
  useEffect(() => {
    const closeAll = (except?: Element | null) => {
      document.querySelectorAll<HTMLDetailsElement>('details.fv-menu[open]').forEach(el => {
        if (!except || el !== except) el.removeAttribute('open')
      })
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null
      const inside = target?.closest('details.fv-menu') ?? null
      closeAll(inside)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  // Refresh analysis views from backend WITHOUT re-designing (view/axis/points change)
  const refreshAnalysis = useCallback(
    async (
      rec: DesignRecord,
      nextRange: FrequencyRangeMode,
      nextPoints: number,
      includeSwept = false,
    ) => {
      const seq = ++analyzeSeqRef.current
      try {
        const views: string[] = [
          'magnitude',
          'phase',
          'zero_phase',
          'group_delay',
          'phase_delay',
          'impulse',
          'step',
          'zero_pole',
        ]
        if (includeSwept) views.push('swept_sine')
        const res = await postAnalyze({
          design_id: rec.design_id,
          views,
          frequency_range: nextRange,
          num_points: nextPoints,
        })
        if (analyzeSeqRef.current !== seq) return
        setCurrentAnalysis(prev => ({
          ...res.analysis,
          swept_sine: includeSwept ? res.analysis.swept_sine : prev?.swept_sine,
        }))
      } catch (err) {
        if (analyzeSeqRef.current === seq) {
          notify((err as Error).message)
        }
      }
    },
    [notify],
  )

  // Core Design invocation
  const runDesign = useCallback(
    async (targetDraft: FvtoolDraft) => {
      const seq = ++designSeqRef.current
      const reqId = `fv-${Date.now()}-${seq}`
      setActiveRequestId(reqId)
      setStatus('computing')
      setErrorField(undefined)
      setErrorMessage('')

      try {
        const payload = buildDesignPayload(targetDraft, reqId)
        const rec = await postDesign(payload)
        if (designSeqRef.current !== seq) return // Ignore stale out-of-order response!

        const nextRange: FrequencyRangeMode =
          rec.filter.coefficient_type === 'complex' ? 'centered' : 'single_sided'
        setFreqRange(nextRange)
        setNormalizedAxis(rec.filter.fs_hz === null)

        // Fetch full analysis suite once for the newly designed immutable design_id
        const anaRes = await postAnalyze({
          design_id: rec.design_id,
          views: [
            'magnitude',
            'phase',
            'zero_phase',
            'group_delay',
            'phase_delay',
            'impulse',
            'step',
            'zero_pole',
          ],
          frequency_range: nextRange,
          num_points: displayPoints,
        })
        if (designSeqRef.current !== seq) return

        setCurrentRecord(rec)
        setCurrentAnalysis(anaRes.analysis)
        setCurrentVisible(true)
        setStatus('updated')
        setFreqXRangeOverride(null)
        setPanelYRanges({})
        setZoomUndoStack([])
        setDrawerOpen(false)
      } catch (err) {
        if (designSeqRef.current !== seq) return
        const apiErr = err instanceof FvtoolApiError ? err : new FvtoolApiError((err as Error).message)
        setStatus('failed')
        setErrorField(apiErr.field)
        setErrorMessage(apiErr.message)
      } finally {
        if (designSeqRef.current === seq) {
          setActiveRequestId('')
        }
      }
    },
    [displayPoints],
  )

  function begin(next: FvtoolDraft, calculate: boolean) {
    ++designSeqRef.current
    ++analyzeSeqRef.current
    setDraft(next)
    setStatus('idle')
    setErrorField(undefined)
    setErrorMessage('')
    setCurrentRecord(null)
    setCurrentAnalysis(null)
    setParamsCollapsed(false)
    setDrawerOpen(!calculate && window.matchMedia('(max-width: 1120px)').matches)
    setMaximizedPanel(null)
    setShowAxisEditor(false)
    setMarkers([])
    setDeltaA(null)
    setDeltaB(null)
    setFreqXRangeOverride(null)
    setPanelYRanges({})
    setZoomUndoStack([])
    setHoverFreqDisplay(null)
    setDockCollapsed(false)
    setLayout('single')
    setPanelViews(['magnitude', 'group_delay', 'phase', 'impulse'])
    onNavigate(true)
    if (calculate) void runDesign(next)
  }

  // Re-fetch backend analysis when user changes frequencyRange or displayPoints (NO redesign!)
  async function handleChangeFreqRange(nextRange: FrequencyRangeMode) {
    setFreqRange(nextRange)
    setFreqXRangeOverride(null)
    setZoomUndoStack([])
    if (currentRecord) {
      await refreshAnalysis(currentRecord, nextRange, displayPoints, false)
    }
    // Also refresh pinned analyses on the new frequency range so curves align
    if (pinned.length > 0) {
      const updated = await Promise.all(
        pinned.map(async p => {
          try {
            const res = await postAnalyze({
              design_id: p.record.design_id,
              views: ['magnitude', 'phase', 'zero_phase', 'group_delay', 'phase_delay', 'impulse', 'step', 'zero_pole'],
              frequency_range: nextRange,
              num_points: displayPoints,
            })
            return { ...p, analysis: res.analysis }
          } catch {
            return p
          }
        }),
      )
      setPinned(updated)
    }
  }

  async function handleChangeDisplayPoints(nextPts: number) {
    setDisplayPoints(nextPts)
    if (currentRecord) {
      await refreshAnalysis(currentRecord, freqRange, nextPts, false)
    }
  }

  // Draft edit helpers (mark dirty without erasing old chart)
  function updateDraft(patch: Partial<FvtoolDraft>) {
    setDraft(prev => editDesignDraft(prev, patch))
    setErrorField(undefined)
    if (currentRecord && status !== 'computing') setStatus('dirty')
  }

  function updateEdge(key: keyof FvtoolDraft['edges'], value: string) {
    setDraft(prev => editDesignDraft(prev, {
      criticalFreqsOverride: null,
      edges: { ...prev.edges, [key]: value },
    }))
    setErrorField(undefined)
    if (currentRecord && status !== 'computing') setStatus('dirty')
  }

  function applyPreset(presetId: string) {
    const preset = FVTOOL_PRESETS.find(p => p.id === presetId)
    if (!preset) return
    const next: FvtoolDraft = {
      ...draft,
      ...preset.draft,
      edges: { ...draft.edges, ...(preset.draft.edges ?? {}) },
    }
    setDraft(next)
    setErrorField(undefined)
    setErrorMessage('')
    if (online) void runDesign(next)
  }

  function handleCopyBToA() {
    if (!currentRecord) return
    const next = copyResultToModeA(draft, currentRecord)
    setDraft(next)
    notify('已复制 B 模式求解结果（抽头/阶数与实际求解参数）到 A 模式，原系数已保留')
  }

  async function handleCancel() {
    if (!activeRequestId) return
    try {
      await cancelDesign(activeRequestId)
      notify('已发送取消搜索请求')
    } catch {
      /* ignore */
    }
  }

  // Pin current result to comparison (up to 3 references)
  function handlePinCurrent() {
    if (!currentRecord || !currentAnalysis) return
    if (pinned.length >= 3) {
      notify('最多可固定 3 条参考方案，请先移除一条后再固定')
      return
    }
    if (pinned.some(p => p.record.design_id === currentRecord.design_id)) {
      notify('当前计算结果已在固定对比列表中')
      return
    }
    const usedColors = new Set(pinned.map(p => p.color))
    const color = SCHEME_COLORS.slice(1).find(c => !usedColors.has(c)) ?? SCHEME_COLORS[1]
    setPinned(prev => [
      ...prev,
      {
        id: currentRecord.design_id,
        name: currentRecord.name,
        color,
        visible: true,
        record: currentRecord,
        analysis: currentAnalysis,
        remeasured: null,
      },
    ])
    notify(`已固定「${currentRecord.name}」到方案对比`)
  }

  async function handleRemeasurePinned() {
    if (!currentRecord || pinned.length === 0) return
    setRemeasureBusy(true)
    try {
      const rp = currentRecord.resolved_params as { bands?: BandSpec[] } | null
      const currentBands = rp?.bands ?? []
      const currentTargets = currentRecord.targets ?? currentRecord.measurement.targets
      const updated = await Promise.all(
        pinned.map(async p => {
          try {
            const res = await postMeasure({
              design_id: p.record.design_id,
              bands: currentBands.length > 0 ? currentBands : undefined,
              targets: currentTargets,
            })
            return { ...p, remeasured: res.measurement }
          } catch {
            return p
          }
        }),
      )
      setPinned(updated)
      notify('已按当前方案目标复测全部固定方案')
    } finally {
      setRemeasureBusy(false)
    }
  }

  async function handleRunSweptSine() {
    if (!currentRecord) return
    setSweptBusy(true)
    try {
      await refreshAnalysis(currentRecord, freqRange, displayPoints, true)
      setShowSweptSine(true)
      notify('已完成浮点时域稳态扫频核验')
    } finally {
      setSweptBusy(false)
    }
  }

  async function handleExport(format: 'json' | 'csv') {
    if (!currentRecord) return
    try {
      const res = await postExport(currentRecord.design_id, format)
      saveFile(res.filename, res.content)
      notify(`已导出 ${res.filename}`)
    } catch (err) {
      notify((err as Error).message)
    }
  }

  async function openRecord(rec: DesignRecord) {
    const nextRange: FrequencyRangeMode = rec.filter.coefficient_type === 'complex' ? 'centered' : 'single_sided'
    const anaRes = await postAnalyze({
      design_id: rec.design_id,
      views: ['magnitude', 'phase', 'zero_phase', 'group_delay', 'phase_delay', 'impulse', 'step', 'zero_pole'],
      frequency_range: nextRange,
      num_points: displayPoints,
    })
    begin(draftFromRecord(rec), false)
    setDrawerOpen(false)
    setParamsCollapsed(!rec.request)
    setFreqRange(nextRange)
    setNormalizedAxis(rec.filter.fs_hz === null)
    setCurrentRecord(rec)
    setCurrentAnalysis(anaRes.analysis)
    setCurrentVisible(true)
    setStatus('updated')
  }

  async function handleImport(payload: Record<string, unknown>) {
    const rec = await postImport(payload)
    await openRecord(rec)
    notify(`已导入「${rec.name}」`)
  }

  // Zoom helpers with undo history
  function pushZoomUndo() {
    setZoomUndoStack(prev => [...prev.slice(-30), { freqXRange: freqXRangeOverride, panelYRanges: { ...panelYRanges } }])
  }

  function handleChangeFreqXRange(next: RangePair, pushUndo = true) {
    if (pushUndo) pushZoomUndo()
    setFreqXRangeOverride(next)
  }

  function handleChangePanelYRange(panelIdx: number, next: RangePair | undefined, pushUndo = true) {
    if (pushUndo) pushZoomUndo()
    setPanelYRanges(prev => ({ ...prev, [panelIdx]: next }))
  }

  function handleUndoZoom() {
    setZoomUndoStack(prev => {
      if (!prev.length) return prev
      const last = prev[prev.length - 1]
      setFreqXRangeOverride(last.freqXRange)
      setPanelYRanges(last.panelYRanges)
      return prev.slice(0, -1)
    })
  }

  function handleResetZoom() {
    pushZoomUndo()
    setFreqXRangeOverride(null)
    setPanelYRanges({})
  }

  function handlePresetPassbandZoom() {
    if (!currentRecord) return
    const rp = currentRecord.resolved_params as { bands?: BandSpec[] } | null
    const pbs = (rp?.bands ?? []).filter(b => b.kind === 'passband')
    if (!pbs.length || !currentRecord.filter.fs_hz) {
      notify('当前方案无通带边界信息')
      return
    }
    const fsHz = currentRecord.filter.fs_hz
    const toDisp = (hz: number) => (effectiveNormalized ? (2 * hz) / fsHz : hz / FREQ_UNIT_SCALE[draft.fsUnit])
    const fLo = Math.min(...pbs.map(b => toDisp(b.f_start_hz)))
    const fHi = Math.max(...pbs.map(b => toDisp(b.f_end_hz)))
    const rip = currentRecord.measurement.targets.apass_db ?? 0.2
    const yHalf = Math.max(rip * 1.2, 0.12)
    pushZoomUndo()
    setFreqXRangeOverride({ min: fLo, max: fHi })
    // Apply passband Y-zoom to whichever panel currently shows magnitude
    const nextY = { ...panelYRanges }
    panelViews.forEach((v, idx) => {
      if (v === 'magnitude' || v === 'magnitude_phase') nextY[idx] = { min: -yHalf, max: yHalf }
    })
    setPanelYRanges(nextY)
  }

  function handlePresetStopbandZoom() {
    if (!currentRecord) return
    const rp = currentRecord.resolved_params as { bands?: BandSpec[] } | null
    const sbs = (rp?.bands ?? []).filter(b => b.kind === 'stopband')
    if (!sbs.length || !currentRecord.filter.fs_hz) {
      notify('当前方案无阻带边界信息')
      return
    }
    const fsHz = currentRecord.filter.fs_hz
    const toDisp = (hz: number) => (effectiveNormalized ? (2 * hz) / fsHz : hz / FREQ_UNIT_SCALE[draft.fsUnit])
    const sb = sbs[0]
    const astop = currentRecord.measurement.targets.astop_db ?? 50
    pushZoomUndo()
    setFreqXRangeOverride({ min: toDisp(sb.f_start_hz), max: toDisp(sb.f_end_hz) })
    const nextY = { ...panelYRanges }
    panelViews.forEach((v, idx) => {
      if (v === 'magnitude' || v === 'magnitude_phase') nextY[idx] = { min: -(astop + 35), max: -(astop - 15) }
    })
    setPanelYRanges(nextY)
  }

  function openAxisEditor() {
    setLimXMin(freqXRange.min.toPrecision(6))
    setLimXMax(freqXRange.max.toPrecision(6))
    const p0Y = panelYRanges[0]
    setLimYMin(p0Y ? p0Y.min.toPrecision(6) : '-100')
    setLimYMax(p0Y ? p0Y.max.toPrecision(6) : '6')
    setShowAxisEditor(v => !v)
  }

  function applyAxisLimits() {
    const x1 = Number(limXMin)
    const x2 = Number(limXMax)
    const y1 = Number(limYMin)
    const y2 = Number(limYMax)
    pushZoomUndo()
    if (Number.isFinite(x1) && Number.isFinite(x2) && x2 > x1) {
      setFreqXRangeOverride({
        min: Math.max(fullFreqXRange.min, x1),
        max: Math.min(fullFreqXRange.max, x2),
      })
    }
    if (Number.isFinite(y1) && Number.isFinite(y2) && y2 > y1) {
      setPanelYRanges(prev => ({ ...prev, 0: { min: y1, max: y2 } }))
    }
    setShowAxisEditor(false)
  }

  // Marker actions
  function addMarkerAtDisplay(freqDisp: number, source: MarkerPoint['source']) {
    const clamped = Math.max(fullFreqXRange.min, Math.min(fullFreqXRange.max, freqDisp))
    const fsHz = primaryFsHz
    const freqHz = effectiveNormalized ? (fsHz ? (clamped * fsHz) / 2 : null) : clamped * FREQ_UNIT_SCALE[draft.fsUnit]
    const freqNorm = effectiveNormalized ? clamped : fsHz ? (2 * (freqHz ?? 0)) / fsHz : 0
    const id = nextMarkerId.current++
    const mk: MarkerPoint = { id, label: `M${id}`, freqHz, freqNorm, source }
    setMarkers(prev => [...prev, mk])
    setDeltaA(prev => (prev === null ? id : prev))
    setDeltaB(prev => (prev === null && deltaA !== null ? id : prev))
  }

  async function addMarkerExact(val: number) {
    addMarkerAtDisplay(val, '精确求值')
    if (currentRecord && online) {
      try {
        await postMeasure({
          design_id: currentRecord.design_id,
          evaluate_points: effectiveNormalized
            ? { freqs_norm: [val] }
            : { freqs_hz: [val * FREQ_UNIT_SCALE[draft.fsUnit]] },
        })
      } catch {
        /* local exact evaluator already matches double precision */
      }
    }
  }

  function moveMarker(id: number, freqDisp: number) {
    const fsHz = primaryFsHz
    const freqHz = effectiveNormalized ? (fsHz ? (freqDisp * fsHz) / 2 : null) : freqDisp * FREQ_UNIT_SCALE[draft.fsUnit]
    const freqNorm = effectiveNormalized ? freqDisp : fsHz ? (2 * (freqHz ?? 0)) / fsHz : 0
    setMarkers(prev => prev.map(m => (m.id === id ? { ...m, freqHz, freqNorm, source: '拖拽拾取' } : m)))
  }

  function deleteMarker(id: number) {
    setMarkers(prev => prev.filter(m => m.id !== id))
    if (deltaA === id) setDeltaA(null)
    if (deltaB === id) setDeltaB(null)
  }

  // Build visible chart schemes (Current + Pinned)
  const chartSchemes: ChartScheme[] = useMemo(() => {
    const list: ChartScheme[] = []
    if (currentRecord && currentAnalysis) {
      list.push({
        id: currentRecord.design_id,
        name: currentRecord.name,
        color: SCHEME_COLORS[0],
        visible: currentVisible,
        isPrimary: true,
        record: currentRecord,
        analysis: currentAnalysis,
      })
    }
    for (const p of pinned) {
      list.push({
        id: p.id,
        name: p.name,
        color: p.color,
        visible: p.visible,
        isPrimary: false,
        record: p.record,
        analysis: p.analysis,
      })
    }
    return list
  }, [currentRecord, currentAnalysis, currentVisible, pinned])

  const activePanelIndices = useMemo(() => {
    if (maximizedPanel !== null) return [maximizedPanel]
    const count = layout === 'single' ? 1 : layout === 'dual' ? 2 : 4
    return Array.from({ length: count }, (_, i) => i)
  }, [layout, maximizedPanel])

  const bands: BandSpec[] = useMemo(() => {
    const rp = currentRecord?.resolved_params as { bands?: BandSpec[] } | null
    return rp?.bands ?? []
  }, [currentRecord])

  // Hover readout text
  const hoverText = useMemo(() => {
    if (hoverFreqDisplay === null || !currentRecord) return null
    const flt = currentRecord.filter
    const wRad = effectiveNormalized
      ? hoverFreqDisplay * Math.PI
      : flt.fs_hz
        ? (2 * Math.PI * hoverFreqDisplay * FREQ_UNIT_SCALE[draft.fsUnit]) / flt.fs_hz
        : hoverFreqDisplay * Math.PI
    const ev = evaluateFilterAtOmega(flt, wRad)
    return `${hoverFreqDisplay.toFixed(3)} ${effectiveNormalized ? '×π' : draft.fsUnit} · |H|=${ev.magDb.toFixed(3)} dB · ∠H=${ev.phaseWrappedDeg.toFixed(1)}° · τg=${ev.gdSamples !== null ? ev.gdSamples.toFixed(3) + ' samp' : '—'}`
  }, [hoverFreqDisplay, currentRecord, effectiveNormalized, draft.fsUnit])

  const statusMeta: Record<CalcStatus, { label: string; cls: string }> = {
    idle: { label: '未计算', cls: 'is-idle' },
    computing: { label: '计算中…', cls: 'is-busy' },
    updated: { label: '已更新', cls: 'is-ok' },
    dirty: { label: '已修改 · 图为上次结果', cls: 'is-dirty' },
    failed: { label: currentRecord ? '计算失败（保留上次结果）' : '计算失败', cls: 'is-err' },
  }

  const importDialog = importOpen && <ImportModal onClose={() => setImportOpen(false)} onSubmit={handleImport} />
  if (!studio) return <div className="fv-page">
    <FvtoolEntry initialTaps={initialTaps} online={online} checking={checking} busy={status === 'computing'}
      resume={currentRecord?.name} onResume={() => onNavigate(true)} onStart={begin}
      onRestore={async id => openRecord(await fetchDesignById(id))}
      onImport={() => setImportOpen(true)} onReconnect={() => void refreshCapabilities()}/>
    {importDialog}
  </div>

  return (
    <div className="fv-page">
      {/* Full-bleed architectural workspace: left inspector rail + right editorial studio */}
      <div className={'fv-workspace' + (paramsCollapsed ? ' params-collapsed' : '')}>
        {!paramsCollapsed && (
          <div className="fv-left-wrap">
            <ParamPanel
              draft={draft}
              onChange={updateDraft}
              onChangeEdge={updateEdge}
              onApplyPreset={applyPreset}
              onCopyBToA={handleCopyBToA}
              capabilities={capabilities}
              currentRecord={currentRecord}
              busy={status === 'computing'}
              online={online}
              errorField={errorField}
              errorMessage={errorMessage}
              onDesign={() => void runDesign(draft)}
              onCancel={() => void handleCancel()}
              onCollapse={() => setParamsCollapsed(true)}
            />
          </div>
        )}

        {/* Narrow screen drawer */}
        {drawerOpen && (
          <div className="fv-drawer-backdrop" onClick={() => setDrawerOpen(false)}>
            <div className="fv-drawer-sheet" onClick={e => e.stopPropagation()}>
              <ParamPanel
                draft={draft}
                onChange={updateDraft}
                onChangeEdge={updateEdge}
                onApplyPreset={applyPreset}
                onCopyBToA={handleCopyBToA}
                capabilities={capabilities}
                currentRecord={currentRecord}
                busy={status === 'computing'}
                online={online}
                errorField={errorField}
                errorMessage={errorMessage}
                onDesign={() => void runDesign(draft)}
                onCancel={() => void handleCancel()}
                onCollapse={() => setDrawerOpen(false)}
                drawerMode
              />
            </div>
          </div>
        )}

        {/* Right Editorial Studio */}
        <div className="fv-right-col">
          {/* Integrated Editorial Header & Telemetry Strip */}
          <header className="fv-header">
            <div className="fv-header-top">
              <div className="fv-title-cluster">
                <button
                  type="button"
                  className="fv-ghost-btn fv-drawer-trigger"
                  onClick={() => setDrawerOpen(true)}
                >
                  <SlidersHorizontal size={14} />
                  参数
                </button>
                {paramsCollapsed && (
                  <button
                    type="button"
                    className="fv-ghost-btn fv-uncollapse-btn"
                    onClick={() => setParamsCollapsed(false)}
                  >
                    <SlidersHorizontal size={14} />
                    展开参数
                  </button>
                )}
                <input
                  aria-label="方案名称"
                  className="fv-name-input"
                  value={draft.name}
                  onChange={e => setDraft(prev => ({ ...prev, name: e.target.value }))}
                />
                <span className={'fv-dot-status ' + statusMeta[status].cls}>
                  {status === 'computing' && <LoaderCircle size={12} className="fv-spin" />}
                  {statusMeta[status].label}
                </span>
                {!online && (
                  <span className="fv-offline-note">
                    <AlertCircle size={13} />
                    {checking ? '连接中…' : portable ? '单文件版需本机后端' : '后端未连接'}
                    {!portable && !checking && (
                      <button type="button" onClick={() => void refreshCapabilities()}>
                        重连
                      </button>
                    )}
                  </span>
                )}
              </div>

              <div className="fv-header-actions">
                <button
                  type="button"
                  className="fv-ghost-btn"
                  disabled={status === 'computing'}
                  onClick={() => onNavigate(false)}
                >
                  <FilePlus2 size={14} />
                  新建 / 最近
                </button>
                <button
                  type="button"
                  className="fv-ghost-btn"
                  onClick={() => {
                    setDraft(prev => ({ ...prev, name: prev.name + ' 副本' }))
                    notify('已复制当前参数草稿')
                  }}
                >
                  <Copy size={14} />
                  复制
                </button>
                <button
                  type="button"
                  className="fv-ghost-btn"
                  disabled={!currentRecord || !currentAnalysis}
                  onClick={handlePinCurrent}
                >
                  <Pin size={14} />
                  固定对比<code>{pinned.length}/3</code>
                </button>
                <button type="button" className="fv-ghost-btn" disabled={!online || status === 'computing'} onClick={() => setImportOpen(true)}>
                  <Upload size={14} />
                  导入
                </button>
                <details className="fv-menu">
                  <summary className="fv-ghost-btn">
                    <Download size={14} />
                    导出
                    <ChevronDown size={13} />
                  </summary>
                  <div className="fv-menu-pop">
                    <button
                      type="button"
                      disabled={!currentRecord || !online}
                      onClick={e => {
                        ;(e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open')
                        void handleExport('csv')
                      }}
                    >
                      <span>导出浮点系数 CSV</span>
                      <code>.csv</code>
                    </button>
                    <button
                      type="button"
                      disabled={!currentRecord || !online}
                      onClick={e => {
                        ;(e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open')
                        void handleExport('json')
                      }}
                    >
                      <span>导出完整快照 JSON</span>
                      <code>.json</code>
                    </button>
                  </div>
                </details>
              </div>
            </div>

            {typeof currentRecord?.resolved_params?.tradeoff_note === 'string' && (
              <div className="fv-tradeoff-note">{currentRecord.resolved_params.tradeoff_note}</div>
            )}
          </header>

          {/* Calm Single-Row Linear Command Bar */}
          <div className="fv-cmdbar">
            <div className="fv-cmd-left">
              <div className="fv-seg compact icon-only" role="group" aria-label="图表布局">
                <button
                  type="button"
                  title="单图布局"
                  aria-label="单图"
                  aria-pressed={layout === 'single' && maximizedPanel === null}
                  onClick={() => {
                    setLayout('single')
                    setMaximizedPanel(null)
                    setPanelViews(prev => [DEFAULT_PANEL_VIEWS.single[0], ...prev.slice(1)])
                  }}
                >
                  <Square size={12} />
                </button>
                <button
                  type="button"
                  title="双图布局"
                  aria-label="双图"
                  aria-pressed={layout === 'dual' && maximizedPanel === null}
                  onClick={() => {
                    setLayout('dual')
                    setMaximizedPanel(null)
                    setPanelViews(prev => [DEFAULT_PANEL_VIEWS.dual[0], DEFAULT_PANEL_VIEWS.dual[1], ...prev.slice(2)])
                  }}
                >
                  <Rows2 size={12} />
                </button>
                <button
                  type="button"
                  title="四图布局"
                  aria-label="四图"
                  aria-pressed={layout === 'quad' && maximizedPanel === null}
                  onClick={() => {
                    setLayout('quad')
                    setMaximizedPanel(null)
                    setPanelViews([...DEFAULT_PANEL_VIEWS.quad])
                  }}
                >
                  <Grid2x2 size={12} />
                </button>
              </div>

              <span className="fv-vsep" />

              <div className="fv-seg compact" role="group" aria-label="缩放与标记工具">
                {(
                  [
                    ['zoom_xy', 'XY', '框选放大 XY', Scan],
                    ['zoom_x', '仅X', '仅缩放 X 轴', MoveHorizontal],
                    ['zoom_y', '仅Y', '仅缩放 Y 轴', MoveVertical],
                    ['pan', '平移', '拖拽平移视图', Hand],
                    ['marker', '游标', '点击曲线添加游标', MapPin],
                  ] as const
                ).map(([id, label, tip, Icon]) => (
                  <button key={id} type="button" title={tip} aria-pressed={tool === id} onClick={() => setTool(id)}>
                    <Icon size={12} />
                    {label}
                  </button>
                ))}
              </div>

              <span className="fv-vsep" />

              <div className="fv-btn-group">
                <button type="button" className="fv-mini-btn" title="撤销缩放" aria-label="撤销缩放" disabled={zoomUndoStack.length === 0} onClick={handleUndoZoom}>
                  <Undo2 size={13} />
                </button>
                <button type="button" className="fv-mini-btn" title="复位视图" aria-label="复位视图" onClick={handleResetZoom}>
                  <RotateCcw size={13} />
                </button>
                <button type="button" className="fv-mini-btn text" disabled={!currentRecord} onClick={handlePresetPassbandZoom}>
                  通带
                </button>
                <button type="button" className="fv-mini-btn text" disabled={!currentRecord} onClick={handlePresetStopbandZoom}>
                  阻带
                </button>
                <button type="button" className={'fv-mini-btn text' + (showAxisEditor ? ' primary' : '')} onClick={openAxisEditor}>
                  范围
                </button>
              </div>
            </div>

            <div className="fv-cmd-right">
              <button
                type="button"
                className="fv-mini-btn text fv-num"
                title="切换归一化 / 物理频率轴"
                disabled={primaryFsHz === null}
                onClick={() => {
                  setNormalizedAxis(v => !v)
                  setFreqXRangeOverride(null)
                }}
              >
                {effectiveNormalized ? '×π' : draft.fsUnit}
              </button>

              <button
                type="button"
                className="fv-mini-btn text"
                title="显示或隐藏通带/阻带设计模板"
                aria-pressed={showMask}
                onClick={() => setShowMask(v => !v)}
              >
                模板
              </button>

              <details className="fv-menu">
                <summary className="fv-mini-btn text">
                  显示设置
                  <ChevronDown size={13} />
                </summary>
                <div className="fv-menu-pop fv-view-opts-pop">
                  <div className="fv-opt-row">
                    <span>频率范围</span>
                    <select
                      aria-label="频率范围"
                      value={freqRange}
                      onChange={e => void handleChangeFreqRange(e.target.value as FrequencyRangeMode)}
                    >
                      <option value="single_sided">单边 [0, Fs/2]</option>
                      <option value="centered">中心双边 [−Fs/2, Fs/2]</option>
                      <option value="full">全周期 [0, Fs]</option>
                    </select>
                  </div>
                  <div className="fv-opt-row">
                    <span>展示点数</span>
                    <select
                      aria-label="展示点数"
                      className="fv-num"
                      value={displayPoints}
                      onChange={e => void handleChangeDisplayPoints(Number(e.target.value))}
                    >
                      <option value={512}>512 pts</option>
                      <option value={2048}>2048 pts</option>
                      <option value={4096}>4096 pts</option>
                    </select>
                  </div>
                  <div className="fv-opt-row">
                    <span>幅度量纲</span>
                    <select
                      aria-label="幅度量纲"
                      value={magScale}
                      onChange={e => {
                        setMagScale(e.target.value as MagScale)
                        setPanelYRanges({})
                      }}
                    >
                      <option value="db">幅度 dB</option>
                      <option value="linear">线性 |H|</option>
                      <option value="squared">幅度平方 |H|²</option>
                    </select>
                  </div>
                  <div className="fv-opt-row">
                    <span>时延单位</span>
                    <select value={delayUnit} onChange={e => setDelayUnit(e.target.value as DelayUnit)}>
                      <option value="samples">samples</option>
                      <option value="ns">ns</option>
                    </select>
                  </div>
                  <div className="fv-opt-row">
                    <span>相位显示</span>
                    <select
                      value={`${phaseWrapped ? 'wrap' : 'unwrap'}_${phaseUnit}`}
                      onChange={e => {
                        const [w, u] = e.target.value.split('_')
                        setPhaseWrapped(w === 'wrap')
                        setPhaseUnit(u as PhaseUnit)
                        setPanelYRanges({})
                      }}
                    >
                      <option value="wrap_deg">包裹 · 度 (°)</option>
                      <option value="unwrap_deg">展开 · 度 (°)</option>
                      <option value="wrap_rad">包裹 · 弧度 (rad)</option>
                      <option value="unwrap_rad">展开 · 弧度 (rad)</option>
                    </select>
                  </div>
                  {currentRecord?.filter.coefficient_type === 'complex' && (
                    <div className="fv-opt-row">
                      <span>复时域视图</span>
                      <select
                        value={timeComplexMode}
                        onChange={e => setTimeComplexMode(e.target.value as 're_im' | 'mag')}
                      >
                        <option value="re_im">实部 / 虚部</option>
                        <option value="mag">幅值 |h[n]|</option>
                      </select>
                    </div>
                  )}
                  <label className="fv-check-row">
                    <input type="checkbox" checked={showInset} onChange={e => setShowInset(e.target.checked)} />
                    低通全频视图显示通带局部图
                  </label>
                  {currentAnalysis?.swept_sine && (
                    <label className="fv-check-row">
                      <input type="checkbox" checked={showSweptSine} onChange={e => setShowSweptSine(e.target.checked)} />
                      <span>叠加时域扫频核验点</span>
                    </label>
                  )}
                </div>
              </details>
            </div>
          </div>

          {showAxisEditor && (
            <div className="fv-axis-bar fv-num">
              <span>X ({effectiveNormalized ? '×π' : draft.fsUnit})</span>
              <input type="number" step="any" value={limXMin} onChange={e => setLimXMin(e.target.value)} />
              <span>~</span>
              <input type="number" step="any" value={limXMax} onChange={e => setLimXMax(e.target.value)} />
              <span className="fv-vsep" />
              <span>主图 Y</span>
              <input type="number" step="any" value={limYMin} onChange={e => setLimYMin(e.target.value)} />
              <span>~</span>
              <input type="number" step="any" value={limYMax} onChange={e => setLimYMax(e.target.value)} />
              <button type="button" className="fv-mini-btn text primary" onClick={applyAxisLimits}>
                应用
              </button>
            </div>
          )}

          {/* Legend & live mono cursor readout */}
          {currentRecord && <div className="fv-substrip">
            <div className="fv-legend-items">
              {chartSchemes.map(sc => (
                <button
                  key={sc.isPrimary ? 'current-' + sc.id : 'pin-' + sc.id}
                  type="button"
                  className={'fv-legend-chip' + (sc.visible ? '' : ' is-hidden')}
                  onClick={() => {
                    if (sc.isPrimary) setCurrentVisible(v => !v)
                    else setPinned(prev => prev.map(p => (p.id === sc.id ? { ...p, visible: !p.visible } : p)))
                  }}
                >
                  <i style={{ background: sc.color }} />
                  <span>{sc.isPrimary && !pinned.length
                    ? `${sc.record.filter.structure.toUpperCase()} · ${sc.record.filter.structure === 'fir' ? sc.record.filter.taps + ' 抽头' : sc.record.filter.order + ' 阶'} · ${formatFreq(sc.record.filter.fs_hz, draft.fsUnit, 2)}`
                    : sc.name + (sc.isPrimary ? ' · 当前' : '')}</span>
                </button>
              ))}
            </div>
            <div className="fv-hover-text fv-num">
              {hoverText ?? '滚轮缩放 · 双击添加游标'}
            </div>
          </div>}

          {/* Chart Sheets Stage */}
          <div className="fv-charts-stage">
            <div className={'fv-charts-grid layout-' + (maximizedPanel !== null ? 'single' : layout)}>
              {!currentRecord || !currentAnalysis ? (
                <div className="fv-chart-empty">
                  {status === 'computing' ? (
                    <>
                      <LoaderCircle size={20} className="fv-spin" />
                      <span>正在计算频响并复验指标…</span>
                    </>
                  ) : !online ? (
                    <>
                      <AlertCircle size={20} />
                      <span>未连接本机 FVTool 后端。请运行 <code>python -m bridge.service</code> 后重试。</span>
                      {!portable && (
                        <button type="button" className="fv-ghost-btn" onClick={() => void refreshCapabilities()}>
                          <RefreshCw size={14} />重新连接
                        </button>
                      )}
                    </>
                  ) : (
                    <span role="status">{errorMessage || '参数调好后，点击计算按钮就能看到频响。'}</span>
                  )}
                </div>
              ) : (
                activePanelIndices.map(panelIdx => (
                  <FvtoolCanvas
                    key={panelIdx}
                    panelIndex={panelIdx}
                    view={panelViews[panelIdx]}
                    onChangeView={nextView => {
                      setPanelViews(prev => prev.map((v, i) => (i === panelIdx ? nextView : v)))
                      setPanelYRanges(prev => ({ ...prev, [panelIdx]: undefined }))
                    }}
                    maximized={maximizedPanel === panelIdx}
                    showInset={showInset && activePanelIndices.length === 1 && !showAxisEditor}
                    onCloseInset={() => setShowInset(false)}
                    onPassbandZoom={handlePresetPassbandZoom}
                    onToggleMaximize={() => setMaximizedPanel(cur => (cur === panelIdx ? null : panelIdx))}
                    schemes={chartSchemes}
                    tool={tool}
                    freqRange={freqRange}
                    normalizedAxis={effectiveNormalized}
                    freqUnit={draft.fsUnit}
                    showMask={showMask}
                    showSweptSine={showSweptSine}
                    magScale={magScale}
                    phaseWrapped={phaseWrapped}
                    phaseUnit={phaseUnit}
                    delayUnit={delayUnit}
                    timeComplexMode={timeComplexMode}
                    freqXRange={freqXRange}
                    fullFreqXRange={fullFreqXRange}
                    onChangeFreqXRange={handleChangeFreqXRange}
                    yRange={panelYRanges[panelIdx]}
                    onChangeYRange={(nextY, push) => handleChangePanelYRange(panelIdx, nextY, push)}
                    markers={markers}
                    onAddMarker={addMarkerAtDisplay}
                    onMoveMarker={moveMarker}
                    hoverFreqDisplay={hoverFreqDisplay}
                    onHoverFreqDisplay={setHoverFreqDisplay}
                    bands={bands}
                    astopTargetDb={currentRecord.measurement.targets.astop_db}
                    apassTargetDb={currentRecord.measurement.targets.apass_db}
                  />
                ))
              )}
            </div>
          </div>

          {/* Editorial Bottom Dock */}
          <BottomDock
            collapsed={dockCollapsed || maximizedPanel !== null}
            onToggleCollapse={() => {
              if (maximizedPanel !== null) {
                setMaximizedPanel(null)
                setDockCollapsed(false)
              } else setDockCollapsed(v => !v)
            }}
            height={dockHeight}
            onResizeHeight={setDockHeight}
            currentRecord={currentRecord}
            currentAnalysis={currentAnalysis}
            pinned={pinned}
            freqUnit={draft.fsUnit}
            normalizedAxis={effectiveNormalized}
            markers={markers}
            deltaA={deltaA}
            deltaB={deltaB}
            onSelectDelta={(slot, id) => {
              if (slot === 'A') setDeltaA(id)
              else setDeltaB(id)
            }}
            onAddMarkerExact={val => void addMarkerExact(val)}
            onDeleteMarker={deleteMarker}
            onClearMarkers={() => {
              setMarkers([])
              setDeltaA(null)
              setDeltaB(null)
            }}
            onTogglePinnedVisible={id =>
              setPinned(prev => prev.map(p => (p.id === id ? { ...p, visible: !p.visible } : p)))
            }
            onRenamePinned={(id, nextName) =>
              setPinned(prev => prev.map(p => (p.id === id ? { ...p, name: nextName } : p)))
            }
            onRemovePinned={id => setPinned(prev => prev.filter(p => p.id !== id))}
            onRemeasurePinned={() => void handleRemeasurePinned()}
            remeasureBusy={remeasureBusy}
            onRunSweptSine={() => void handleRunSweptSine()}
            sweptBusy={sweptBusy}
            onExport={fmt => void handleExport(fmt)}
            copy={copy}
          />
        </div>
      </div>

      {importDialog}
    </div>
  )
}
