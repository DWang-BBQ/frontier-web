import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PROFILE_NAME, type TaskStatus } from '../data.ts'
import { DTS_SAMPLE_IDS, track, type Tracked } from '../tracking.ts'
import {
  getOfflineDtsDetail,
  getOfflineDtsTransitionConfig,
  isOfflineDtsFixtureId,
  OFFLINE_DTS_FIXTURE_IDS,
  saveDemoDraft,
} from './fixtures.ts'
import type {
  DtsTicket,
  DtsTicketDetail,
  DtsTicketsResponse,
  DtsTransitionConfig,
} from './types.ts'

export type { DtsTicket, DtsTicketsResponse }

export const dtsBaseApi = '/api/dts'
export const dtsApi = '/api/dts/tickets'
export const portable = typeof location !== 'undefined' && location.protocol === 'file:'

export function mapDtsStatus(ticket: DtsTicket): TaskStatus {
  if (ticket.flowState === 'FS99' || ticket.flowState === 'FS01') return '已闭环'
  if (['DTS001', 'DTS002', 'DTS003'].includes(ticket.status)) return '待分诊'
  if (['DTS009', 'DTS010'].includes(ticket.status)) return '待验证'
  return '进行中'
}

function priorityFor(severity: string) {
  if (severity === 'Critical') return 4
  if (severity === 'Major') return 3
  if (severity === 'Minor') return 2
  return 1
}

function dtsHttpError(message: string, status: number): Error {
  const error = new Error(message)
  Object.assign(error, { status })
  return error
}

export function dtsTicketToTask(ticket: DtsTicket): Tracked {
  const status = mapDtsStatus(ticket)
  return track({
    id: ticket.id,
    type: 'ISS',
    title: ticket.title || ticket.id,
    status,
    domain: ticket.product || 'DTS',
    stageId: ticket.status || 'DTS',
    assignee: PROFILE_NAME,
    updatedAt: ticket.statusName || '',
    repoPath: '',
    sshHost: '',
    linkedPaId: null,
    spec: `${ticket.statusName || ticket.status} · ${ticket.severityName || ticket.severity || '未分级'} · ${ticket.version || ticket.product || '未填写版本'}`,
    targetMetrics: [],
    reviewSnippet: null,
    timeline: [{
      time: ticket.createdAt || '',
      author: 'DTS',
      tag: ticket.statusName || ticket.status,
      content: ticket.title || ticket.id,
    }],
    remoteUrl: ticket.url,
    source: 'dts',
    dtsMeta: {
      dtsBizNo: ticket.id,
      statusCode: ticket.status,
      statusName: ticket.statusName,
      flowState: ticket.flowState,
      flowStateName: ticket.flowStateName,
      severityCode: ticket.severity,
      severityName: ticket.severityName,
      product: ticket.product,
      version: ticket.version,
      handler: ticket.handler,
      creator: ticket.creator,
      createdAt: ticket.createdAt,
    },
  }, {
    severity: ticket.severityName || ticket.severity || '一般',
    version: ticket.version || ticket.product || '',
    priority: priorityFor(ticket.severity),
    unread: ticket.flowState === 'FS00',
  })
}

export function mergeDtsTasks(prev: Tracked[], incoming: Tracked[], online: boolean): Tracked[] {
  if (!online) return prev
  const existingById = new Map(prev.map(t => [t.id, t]))
  const mergedIncoming = incoming.map(remote => {
    const existing = existingById.get(remote.id)
    if (!existing) return remote
    const localEntries = existing.timeline.filter(entry => entry.author !== 'DTS')
    return {
      ...remote,
      dtsMeta: remote.dtsMeta ? {
        ...remote.dtsMeta,
        hasDraft: existing.dtsMeta?.hasDraft ?? remote.dtsMeta.hasDraft,
      } : existing.dtsMeta,
      personal: {
        ...remote.personal,
        ...existing.personal,
        severity: remote.personal.severity || existing.personal.severity,
        version: remote.personal.version || existing.personal.version,
      },
      timeline: localEntries.length ? [...localEntries, ...remote.timeline] : remote.timeline,
    }
  })
  const incomingIds = new Set(mergedIncoming.map(t => t.id))
  const withoutRemote = prev.filter(
    t => t.source !== 'dts' && !DTS_SAMPLE_IDS.has(t.id) && !OFFLINE_DTS_FIXTURE_IDS.has(t.id) && !incomingIds.has(t.id),
  )
  return [...mergedIncoming, ...withoutRemote]
}

export async function dtsRequest<T>(path: string, body?: object): Promise<T> {
  let response
  try {
    response = await fetch(dtsBaseApi + path, body ? {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Frontier': 'dts' },
      cache: 'no-store',
    } : { cache: 'no-store' })
  } catch {
    throw new Error('本地 DTS 服务连接中断，请确认 bridge.service 已启动。')
  }
  if (!response.ok) {
    let detail = ''
    try {
      const text = await response.text()
      if (text) {
        try {
          const parsed = JSON.parse(text) as { detail?: unknown }
          if (typeof parsed.detail === 'string') detail = parsed.detail
        } catch {
          // Preserve the upstream HTTP status even when the error body is not JSON.
        }
      }
    } catch {
      // A response read failure must not hide the HTTP status.
    }
    throw dtsHttpError(detail || `DTS 请求失败（HTTP ${response.status}）。`, response.status)
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw dtsHttpError('未连接本地 DTS 服务。', response.status)
  }
  let text: string
  try {
    text = await response.text()
  } catch {
    throw dtsHttpError('DTS 响应读取失败。', response.status)
  }
  if (!text) {
    throw dtsHttpError('DTS 返回空响应。', response.status)
  }
  let result: T
  try {
    result = JSON.parse(text) as T
  } catch {
    throw dtsHttpError('DTS 返回内容不是有效 JSON。', response.status)
  }
  return result
}

export async function fetchDtsDetail(dtsNo: string): Promise<{ detail: DtsTicketDetail; isDemo: boolean }> {
  if (!portable) {
    try {
      const detail = await dtsRequest<DtsTicketDetail>(`/tickets/${encodeURIComponent(dtsNo)}/related-info`)
      return { detail, isDemo: false }
    } catch (err) {
      if (isOfflineDtsFixtureId(dtsNo)) {
        const offline = getOfflineDtsDetail(dtsNo)
        if (offline) return { detail: offline, isDemo: true }
      }
      throw err
    }
  }
  const offline = getOfflineDtsDetail(dtsNo)
  if (offline) return { detail: offline, isDemo: true }
  throw new Error('离线模式下找不到该 DTS 样例详情。')
}

export async function fetchDtsTransitionConfig(dtsNo: string): Promise<DtsTransitionConfig> {
  if (!portable) {
    try {
      return await dtsRequest<DtsTransitionConfig>(`/tickets/${encodeURIComponent(dtsNo)}/transition-config`)
    } catch (err) {
      if (isOfflineDtsFixtureId(dtsNo)) {
        const offline = getOfflineDtsTransitionConfig(dtsNo)
        if (offline) return offline
      }
      throw err
    }
  }
  const offline = getOfflineDtsTransitionConfig(dtsNo)
  if (offline) return offline
  throw new Error('离线模式下找不到该 DTS 走单配置。')
}

export async function fetchDtsFieldOptions(
  kind: 'dependency' | 'pbiPath' | 'pbiLikeName',
  arguments_: Record<string, unknown>,
): Promise<unknown> {
  const result = await dtsRequest<{ kind: string; result: unknown }>('/fields/options', {
    kind,
    arguments: arguments_,
  })
  return result.result
}

export async function saveDtsDraft(
  dtsNo: string,
  payload: { eventNo: string; expectedNodeNo?: string; targetNodeNo: string; dtsInfo: Record<string, unknown> },
  options: { isDemo?: boolean; handler?: string } = {},
) {
  if (options.isDemo && isOfflineDtsFixtureId(dtsNo)) {
    const saved = saveDemoDraft(dtsNo, payload.eventNo, payload.dtsInfo, options.handler || PROFILE_NAME)
    return { id: dtsNo, saved: true, draft: saved, isDemo: true }
  }
  const result = await dtsRequest<{ id: string; saved: boolean; result: unknown }>(
    `/tickets/${encodeURIComponent(dtsNo)}/draft`,
    payload,
  )
  if (result?.saved !== true || result.id !== dtsNo) throw new Error('未确认草稿保存成功，请刷新核对。')
  return { ...result, isDemo: false }
}

export async function executeDtsTicket(
  dtsNo: string,
  payload: { eventNo: string; expectedNodeNo: string; targetNodeNo: string; dtsInfo: Record<string, unknown> },
  options: { isDemo?: boolean } = {},
) {
  if (options.isDemo && isOfflineDtsFixtureId(dtsNo)) {
    return { id: dtsNo, executed: true, isDemo: true }
  }
  const result = await dtsRequest<{ id: string; executed: boolean; result: unknown }>(
    `/tickets/${encodeURIComponent(dtsNo)}/execute`,
    payload,
  )
  if (result?.executed !== true || result.id !== dtsNo) throw new Error('未确认走单成功，请刷新核对，避免重复提交。')
  return { ...result, isDemo: false }
}

export function useDtsTickets(filter = 'myTodos', onSync?: (tasks: Tracked[]) => void) {
  const [data, setData] = useState<DtsTicketsResponse>()
  const [online, setOnline] = useState(false)
  const [loading, setLoading] = useState(!portable)
  const [error, setError] = useState('')
  const serial = useRef(0)
  const onSyncRef = useRef(onSync)
  useEffect(() => { onSyncRef.current = onSync }, [onSync])

  const refresh = useCallback(async () => {
    if (portable) return
    const current = ++serial.current
    setLoading(true)
    try {
      const response = await fetch(`${dtsApi}?filter=${encodeURIComponent(filter)}`, { cache: 'no-store' })
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('未连接本地 DTS 服务。')
      }
      const result: DtsTicketsResponse & { detail?: unknown } = await response.json()
      if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'DTS 问题单获取失败。')
      if (serial.current === current) {
        const nextTasks = (result.tickets ?? []).map(dtsTicketToTask)
        setData(result)
        setOnline(true)
        setError('')
        onSyncRef.current?.(nextTasks)
      }
    } catch (exc) {
      if (serial.current === current) {
        setOnline(false)
        setError(exc instanceof Error ? exc.message : 'DTS 问题单获取失败。')
      }
    } finally {
      if (serial.current === current) setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    if (portable) return
    queueMicrotask(() => void refresh())
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const tasks = useMemo(() => (data?.tickets ?? []).map(dtsTicketToTask), [data])
  return { data, tasks, online, loading, error, refresh }
}
