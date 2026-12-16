import { useCallback, useEffect, useState } from 'react'
import { sampleReport, type Action, type Report, type Snapshot } from './model'

export const api = '/api/reviews'
export const portable = location.protocol === 'file:'
export async function request<T>(path='', body?:object):Promise<T> {
  let response
  try {
    response = await fetch(api+path, body ? {
      method:'POST', body:JSON.stringify(body), headers:{'Content-Type':'application/json','X-Frontier':'review'},
    } : {cache:'no-store'})
  } catch { throw new Error('本地服务连接中断，请重新连接。') }
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('未连接本地检视服务。')
  const result = await response.json()
  if (!response.ok) throw new Error(typeof result.detail==='string'?result.detail:'请检查输入内容。')
  return result
}

export function useReviews() {
  const [data, set] = useState<Snapshot>()
  const [online, connect] = useState(false)
  const [loading, check] = useState(!portable)
  const running = data?.runs.filter(r=>r.status==='running').length ?? 0
  const refresh = useCallback(async()=>{
    if (portable) return
    try { set(await request<Snapshot>()); connect(true) }
    catch { connect(false) }
    finally { check(false) }
  },[])
  useEffect(()=>{
    if (portable) return
    queueMicrotask(()=>void refresh())
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[refresh])
  useEffect(()=>{
    if (!running) return
    const stream = new EventSource(api+'/events')
    stream.onmessage = message=>{set(JSON.parse(message.data));connect(true)}
    stream.onerror = ()=>connect(false)
    return ()=>stream.close()
  },[running])
  async function start(merge_url:string, backend:string, task_id:string) {
    const {id} = await request<{id:string}>('', {merge_url,backend,task_id})
    await refresh()
    location.hash = 'review/'+id
  }
  async function cancel(id:string) {
    set(await request<Snapshot>('/'+id+'/cancel',{}))
  }
  return { data, online, loading, refresh, start, cancel, running }
}
export type Reviews = ReturnType<typeof useReviews>

const key = 'frontier.rf.review.example.v1'
export async function getReport(id:string):Promise<Report> {
  if (id!=='example') return request<Report>('/'+id)
  try { return {...sampleReport, actions: JSON.parse(localStorage.getItem(key) || '[]')} }
  catch { return sampleReport }
}
export function saveExample(actions:Action[]) {
  try { localStorage.setItem(key, JSON.stringify(actions)) }
  catch { throw new Error('无法保存示例讨论，请检查浏览器存储空间。') }
}
