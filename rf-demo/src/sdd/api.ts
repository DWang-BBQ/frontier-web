import { useCallback, useEffect, useState } from 'react'
import { sampleRun, type ChatMode, type GitMode, type SddRevision, type SddRun, type SddSnapshot, type SddStep } from './model'

export const sddApi = '/api/sdd'
export const portable = location.protocol === 'file:'

export async function sddRequest<T>(path = '', body?: object): Promise<T> {
  let response
  try {
    response = await fetch(sddApi + path, body ? {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Frontier': 'sdd' },
    } : { cache: 'no-store' })
  } catch {
    throw new Error('本地服务连接中断，请重新连接。')
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('未连接本地 SDD 服务。')
  }
  const result = await response.json()
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '请检查输入内容。')
  return result
}

export function useSdd() {
  const [data, set] = useState<SddSnapshot>()
  const [online, connect] = useState(false)
  const [loading, check] = useState(!portable)
  const running = data?.runs.filter(r => r.status === 'running').length ?? 0

  const refresh = useCallback(async () => {
    if (portable) return
    try { set(await sddRequest<SddSnapshot>()); connect(true) }
    catch { connect(false) }
    finally { check(false) }
  }, [])

  useEffect(() => {
    if (portable) return
    queueMicrotask(() => void refresh())
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  useEffect(() => {
    if (!running) return
    const stream = new EventSource(sddApi + '/events')
    stream.onmessage = message => { set(JSON.parse(message.data)); connect(true) }
    stream.onerror = () => connect(false)
    return () => stream.close()
  }, [running])

  async function create(payload: {
    project: string; requirement: string; task_id: string; base_branch: string; branch: string; git_mode: GitMode
  }) {
    const { id } = await sddRequest<{ id: string }>('', payload)
    await refresh()
    location.hash = 'sdd/' + id
  }

  async function runStep(id: string, step: SddStep, body: { accept_assumptions?: boolean; git_mode?: GitMode; branch?: string } = {}) {
    const detail = await sddRequest<SddRun>(`/${id}/steps/${step}/run`, body)
    await refresh()
    return detail
  }

  async function chatStep(id: string, step: SddStep, mode: ChatMode, message: string) {
    const res = await sddRequest<SddRevision | { queued: boolean }>(`/${id}/steps/${step}/chat`, { mode, message })
    if (mode === 'revise') await refresh()
    return res
  }

  async function cancel(id: string) {
    set(await sddRequest<SddSnapshot>(`/${id}/cancel`, {}))
  }

  return { data, online, loading, running, refresh, create, runStep, chatStep, cancel }
}

export type SddService = ReturnType<typeof useSdd>

const EXAMPLE_KEY = 'frontier.rf.sdd.example.v1'

export function loadExampleSdd(): SddRun {
  try {
    const raw = localStorage.getItem(EXAMPLE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as SddRun
      if (parsed?.schema_version === 'sdd.v1' && parsed.steps?.spec?.data) return parsed
    }
  } catch { /* fallback to seed */ }
  return structuredClone(sampleRun)
}

export function saveExampleSdd(run: SddRun) {
  try { localStorage.setItem(EXAMPLE_KEY, JSON.stringify(run)) }
  catch { /* ignore quota in offline demo */ }
}

export function resetExampleSdd(): SddRun {
  try { localStorage.removeItem(EXAMPLE_KEY) } catch { /* ignore */ }
  return structuredClone(sampleRun)
}
