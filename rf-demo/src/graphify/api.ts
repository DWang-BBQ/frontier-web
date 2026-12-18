import { useCallback, useEffect, useRef, useState } from 'react'
import type { GraphifyMode, GraphifyRun, GraphifySnapshot, GraphQueryResult } from './model'

export const graphifyApi = '/api/graphify'
export const portable = location.protocol === 'file:'

export async function graphifyRequest<T>(path = '', body?: object): Promise<T> {
  let response
  try {
    response = await fetch(graphifyApi + path, body ? {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Frontier': 'graphify' },
    } : { cache: 'no-store' })
  } catch {
    throw new Error('本地 Graphify 服务连接中断，请重新连接。')
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('未连接本地 Graphify 服务。')
  }
  const result = await response.json()
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '请检查输入参数。')
  return result
}

export function useGraphify() {
  const [data, set] = useState<GraphifySnapshot>()
  const [online, connect] = useState(false)
  const [loading, check] = useState(!portable)
  const serial = useRef(0)
  const running = data?.runs.filter(r => r.status === 'running').length ?? 0

  const refresh = useCallback(async () => {
    if (portable) return
    const req = ++serial.current
    try {
      const snapshot = await graphifyRequest<GraphifySnapshot>()
      if (serial.current === req) { set(snapshot); connect(true) }
    } catch {
      if (serial.current === req) connect(false)
    } finally {
      check(false)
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
    const stream = new EventSource(graphifyApi + '/events')
    stream.onmessage = msg => {
      const snapshot: GraphifySnapshot = JSON.parse(msg.data)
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

  async function launch(payload: {
    project: string; subpath: string; mode: GraphifyMode; force_rebuild: boolean; task_id: string
  }) {
    const { id } = await graphifyRequest<{ id: string }>('', payload)
    await refresh()
    location.hash = 'graphify/' + id
  }

  async function cancel(id: string) {
    try { await graphifyRequest<GraphifySnapshot>(`/${id}/cancel`, {}) }
    finally { await refresh() }
  }

  async function detail(id: string) {
    return graphifyRequest<GraphifyRun>('/' + id)
  }

  async function query(id: string, body: { level?: 'file' | 'function'; kind: 'bfs' | 'path' | 'explain'; query?: string; source?: string; target?: string; depth?: number }) {
    return graphifyRequest<GraphQueryResult>(`/${id}/query`, body)
  }

  return { data, online, loading, running, refresh, launch, cancel, detail, query }
}

export type GraphifyService = ReturnType<typeof useGraphify>
