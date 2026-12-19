import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PROFILE_NAME, type TaskStatus } from '../data.ts'
import { DTS_SAMPLE_IDS, track, type Tracked } from '../tracking.ts'

export const dtsApi = '/api/dts/tickets'
export const portable = typeof location !== 'undefined' && location.protocol === 'file:'

export interface DtsTicket {
  id: string
  title: string
  status: string
  statusName: string
  flowState: string
  flowStateName: string
  severity: string
  severityName: string
  product: string
  version: string
  url: string
}

export interface DtsTicketsResponse {
  tickets: DtsTicket[]
  total: number
  page: number
  pageSize: number
  filter: string
}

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
      time: '',
      author: 'DTS',
      tag: ticket.statusName || ticket.status,
      content: ticket.title || ticket.id,
    }],
    remoteUrl: ticket.url,
    source: 'dts',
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
    t => t.source !== 'dts' && !DTS_SAMPLE_IDS.has(t.id) && !incomingIds.has(t.id),
  )
  return [...mergedIncoming, ...withoutRemote]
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
