import { useCallback, useEffect, useRef, useState } from 'react'
import type { DtGateReport } from './model.ts'

export const dtApi = '/api/dt'
export const portable = typeof location !== 'undefined' && location.protocol === 'file:'

export interface DtStats {
  passed: number
  failed: number
  skipped: number
  total: number
  verdict?: 'PASS' | 'BLOCK' | 'ERROR'
  commit_sha?: string
  exit_code?: number | null
  workspace_dirty?: boolean | null
  coverage?: { R2?: string; R3?: string }
}

export interface DtRunSummary {
  id: string
  project: string
  branch: string
  task_id: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  stage: string
  error: string
  started: number
  ended?: number
  duration_ms: number
  stats?: DtStats | null
}

export interface DtRun extends DtRunSummary {
  report?: DtGateReport | null
}

export interface DtSnapshot {
  projects: Record<string, { available: boolean; host: string; busy?: boolean }>
  runs: DtRunSummary[]
}

export interface ReviewDtResult {
  eligible: boolean
  match: { id: string; verified: boolean; stats: DtStats } | null
}

const reviewPath = (id: string) => '/by-review/' + encodeURIComponent(id)

export function fetchReviewDt(id: string) {
  return dtRequest<ReviewDtResult>(reviewPath(id))
}

export function startDt(input: { project: string; branch: string; task_id: string } | { review_id: string }) {
  return 'review_id' in input
    ? dtRequest<{ id: string }>(reviewPath(input.review_id), {})
    : dtRequest<{ id: string }>('', input)
}

export function dtRerun(report: DtGateReport, projects: DtSnapshot['projects']) {
  const { project, branch, task_id } = report
  const original = projects[project]
  if (!original?.available) return { hint: `原项目 ${project} 未配置远端 DT 环境，无法重跑。` }
  if (original.busy) return { hint: '该远端工作区已有 DT 在执行，请等待完成后重试。' }
  return { hint: '', input: { project, branch, task_id } }
}

export async function dtRequest<T>(path = '', body?: object): Promise<T> {
  let response
  try {
    response = await fetch(dtApi + path, body ? {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Frontier': 'dt' },
    } : { cache: 'no-store' })
  } catch {
    throw new Error('本地 DT 服务连接中断，请确认 bridge.service 已启动。')
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('未连接本地 DT 服务。')
  }
  const result = await response.json()
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '请检查 DT 输入。')
  return result
}

export function useDt() {
  const [data, set] = useState<DtSnapshot>()
  const [online, connect] = useState(false)
  const [loading, check] = useState(!portable)
  const serial = useRef(0)
  const running = data?.runs.filter(r => r.status === 'running').length ?? 0

  const refresh = useCallback(async () => {
    if (portable) return
    const req = ++serial.current
    try {
      const snapshot = await dtRequest<DtSnapshot>()
      if (serial.current === req) { set(snapshot); connect(true) }
    } catch {
      if (serial.current === req) connect(false)
    } finally {
      if (serial.current === req) check(false)
    }
  }, [])

  useEffect(() => {
    if (portable) return
    queueMicrotask(() => void refresh())
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  useEffect(() => {
    if (!running) return
    const stream = new EventSource(dtApi + '/events')
    stream.onmessage = msg => {
      const snapshot: DtSnapshot = JSON.parse(msg.data)
      serial.current++
      set(snapshot)
      connect(true)
      if (!snapshot.runs.some(r => r.status === 'running')) stream.close()
    }
    stream.onerror = () => { connect(false); void refresh() }
    return () => stream.close()
  }, [running, refresh])

  useEffect(() => {
    if (portable || online) return
    const timer = window.setInterval(refresh, 5000)
    return () => window.clearInterval(timer)
  }, [online, refresh])

  const launch = useCallback(async (payload: Parameters<typeof startDt>[0]) => {
    const { id } = await startDt(payload)
    await refresh()
    location.hash = 'dt/' + id
    return id
  }, [refresh])

  const detail = useCallback(async (id: string) => {
    return dtRequest<DtRun>('/' + id)
  }, [])

  const cancel = useCallback(async (id: string) => {
    try { await dtRequest<DtSnapshot>(`/${id}/cancel`, {}) }
    finally { await refresh() }
  }, [refresh])

  return { data, online, loading, running, refresh, launch, detail, cancel }
}

export type DtService = ReturnType<typeof useDt>
