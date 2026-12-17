import { useCallback, useEffect, useRef, useState } from 'react'
import type { RequirementFile } from './attachments'
import { sampleRun, type ChatMode, type Depth, type GitMode, type SddRevision, type SddRun, type SddSnapshot, type SddStep } from './model'

export const sddApi = '/api/sdd'
export const portable = location.protocol === 'file:'

export async function extractDocument(file: File, kind: string) {
  if (portable) throw new Error('请连接本机服务解析 Office 或 PDF，离线可用 MD、TXT、CSV。')
  const response = await fetch(sddApi + '/attachments/' + kind + '/extract', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Frontier': 'sdd' }, body: file,
  }).catch(() => { throw new Error('无法连接本机文档解析服务。') })
  const result = await response.json().catch(() => null)
  if (!response.ok || typeof result?.text !== 'string') {
    throw new Error(typeof result?.detail === 'string' ? result.detail : '请检查本机文档解析服务。')
  }
  return result.text as string
}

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
  if (response.status === 409 && body && result.detail?.reason === 'workspace_changed' &&
      typeof result.detail.fingerprint === 'string' && path.includes('/steps/code/')) {
    if ('confirmed_workspace' in body) throw new Error('工作区又有更新，本次未启动编码。请核对后重试。')
    if (!window.confirm(result.detail.message)) throw new Error('已取消编码，工作区改动已保留。')
    return sddRequest<T>(path, { ...body, confirmed_workspace: result.detail.fingerprint })
  }
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '请检查输入内容。')
  return result
}

export function useSdd() {
  const [data, set] = useState<SddSnapshot>()
  const [online, connect] = useState(false)
  const [loading, check] = useState(!portable)
  const serial = useRef(0)
  const running = data?.runs.filter(r => r.status === 'running').length ?? 0

  const refresh = useCallback(async () => {
    if (portable) return
    const request = ++serial.current
    try {
      const snapshot = await sddRequest<SddSnapshot>()
      if (serial.current === request) { set(snapshot); connect(true) }
    } catch { if (serial.current === request) connect(false) }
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
    stream.onmessage = message => {
      const snapshot: SddSnapshot = JSON.parse(message.data)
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

  async function create(payload: {
    project: string; requirement: string; attachments?: RequirementFile[]; task_id: string; base_branch: string; branch: string; git_mode: GitMode; depth: Depth
  }) {
    const { id } = await sddRequest<{ id: string }>('', payload)
    await refresh()
    location.hash = 'sdd/' + id
  }

  async function runStep(run: SddRun, step: SddStep, body: { accept_assumptions?: boolean; git_mode?: GitMode; branch?: string } = {}) {
    try {
      return await sddRequest<SddRun>(`/${run.id}/steps/${step}/run`, { ...body, expected_updated: run.updated })
    } finally { await refresh() }
  }

  async function chatStep(run: SddRun, step: SddStep, mode: ChatMode, message: string) {
    try {
      return await sddRequest<SddRevision | { queued: boolean }>(`/${run.id}/steps/${step}/chat`,
        { mode, message, expected_updated: run.updated })
    } finally { await refresh() }
  }

  async function cancel(id: string, attempt?: string) {
    try {
      await sddRequest<SddSnapshot>(`/${id}/cancel`, { attempt })
    } finally { await refresh() }
  }

  async function reviewDesign(run: SddRun) {
    try {
      return await sddRequest<SddRun>(`/${run.id}/design-review`, { expected_updated: run.updated })
    } finally { await refresh() }
  }

  return { data, online, loading, running, refresh, create, runStep, chatStep, cancel, reviewDesign }
}

export type SddService = ReturnType<typeof useSdd>

const EXAMPLE_KEY = 'frontier.rf.sdd.example.v1'

export function loadExampleSdd(): SddRun {
  try {
    const raw = localStorage.getItem(EXAMPLE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as SddRun
      if (parsed?.schema_version === 'sdd.v1' && parsed.steps?.spec?.data) {
        // Preserve saved demo revisions while filling in chapters added since the first example.
        const spec = parsed.steps.spec.data
        const design = parsed.steps.design.data
        if (!spec.depth && design && sampleRun.steps.spec.data && sampleRun.steps.design.data) {
          const seed = structuredClone(sampleRun.steps)
          const {depth, domain_requirements, feasibility} = seed.spec.data!
          const {architecture, data_structures, test_plan} = seed.design.data!
          Object.assign(spec, {depth, domain_requirements, feasibility})
          Object.assign(design, {architecture, data_structures, algorithms: []})
          design.test_plan.push(...test_plan.filter(t => !design.test_plan.some(existing => existing.cp_id === t.cp_id)))
        }
        return parsed
      }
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
