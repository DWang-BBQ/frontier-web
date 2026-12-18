/** Local FastAPI bridge client for /api/fvtool/*. */
import type {
  AnalysisResult,
  CapabilitiesResponse,
  CoefficientType,
  DesignRecord,
  MeasurementResult,
  ResponseType,
  Structure,
} from './types'

export const fvtoolApi = '/api/fvtool'
export const portable = typeof location !== 'undefined' && location.protocol === 'file:'

export class FvtoolApiError extends Error {
  code: string
  field?: string
  details?: Record<string, unknown>
  requestId?: string
  status: number

  constructor(
    message: string,
    opts: { code?: string; field?: string; details?: Record<string, unknown>; requestId?: string; status?: number } = {},
  ) {
    super(message)
    this.name = 'FvtoolApiError'
    this.code = opts.code ?? 'REQUEST_ERROR'
    this.field = opts.field
    this.details = opts.details
    this.requestId = opts.requestId
    this.status = opts.status ?? 400
  }
}

async function request<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  let response: Response
  try {
    response = await fetch(
      fvtoolApi + path,
      body !== undefined
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Frontier': 'fvtool' },
            body: JSON.stringify(body),
          }
        : { cache: 'no-store' },
    )
  } catch {
    throw new FvtoolApiError('无法连接本机 FVTool 计算服务（请确认已启动 python -m bridge.service）。', {
      code: 'OFFLINE',
      status: 0,
    })
  }

  const ct = response.headers.get('content-type') || ''
  if (!ct.includes('application/json')) {
    throw new FvtoolApiError('未连接本机 FVTool 计算服务。', { code: 'OFFLINE', status: response.status })
  }

  const data = await response.json()
  if (!response.ok) {
    const err = data.error || {}
    const msg =
      typeof err.message === 'string'
        ? err.message
        : typeof data.detail === 'string'
          ? data.detail
          : '滤波器计算请求失败，请检查参数。'
    throw new FvtoolApiError(msg, {
      code: err.code || 'HTTP_' + response.status,
      field: err.field,
      details: err.details,
      requestId: data.request_id,
      status: response.status,
    })
  }
  return data as T
}

export function fetchCapabilities(
  structure: Structure,
  coefficientType: CoefficientType,
  response: ResponseType,
) {
  const qs = new URLSearchParams({
    structure,
    coefficient_type: coefficientType,
    response,
  })
  return request<CapabilitiesResponse>(`/capabilities?${qs.toString()}`)
}

export function postDesign(payload: Record<string, unknown>) {
  return request<DesignRecord & { analysis?: AnalysisResult }>('/design', payload)
}

export function cancelDesign(requestId: string) {
  return request<{ request_id: string; cancelled: boolean }>(`/requests/${encodeURIComponent(requestId)}/cancel`, {})
}

export function postAnalyze(payload: Record<string, unknown>) {
  return request<{ design_id: string | null; request_id?: string | null; analysis: AnalysisResult }>('/analyze', payload)
}

export function postMeasure(payload: Record<string, unknown>) {
  return request<{
    design_id: string | null
    measurement: MeasurementResult
    points?: {
      reading_source: string
      fs_hz: number | null
      points: Array<{
        freq_hz: number | null
        freq_norm: number
        magnitude_db: number | null
        magnitude_linear: number | null
        phase_wrapped_deg: number | null
        group_delay_samples: number | null
        group_delay_ns: number | null
        group_delay_valid: boolean
      }>
      delta: Record<string, number | null> | null
    } | null
  }>('/measure', payload)
}

export function postExport(designId: string, format: 'json' | 'csv') {
  return request<{
    design_id: string
    format: 'json' | 'csv'
    filename: string
    mime_type: string
    content: string
  }>('/export', { design_id: designId, format })
}

export function postImport(payload: Record<string, unknown>) {
  return request<DesignRecord>('/import', payload)
}

export function fetchRecentDesigns(limit = 30) {
  return request<{
    designs: Array<{
      design_id: string
      name: string
      created_at: number
      source: string
      structure: Structure
      coefficient_type: CoefficientType
      fs_hz: number | null
      taps: number | null
      order: number
      sos_sections: number | null
      verdict: string | null
      verdict_label: string | null
    }>
  }>(`/designs?limit=${limit}`)
}

export function fetchDesignById(designId: string) {
  return request<DesignRecord>(`/designs/${encodeURIComponent(designId)}`)
}
