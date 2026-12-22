import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchDtsFieldOptions } from './api'
import {
  collectDtsOptionRequests,
  optionRequestsSignature,
  requestSignature,
} from './dependency'
import { createDtsOptionRequestQueue, type DtsOptionRequestQueue } from './requestQueue'
import type { EvaluatedField } from './engine'
import type { DtsFieldOption } from './types'

export interface DtsFieldOptionsState {
  options: Record<string, DtsFieldOption[]>
  loading: Record<string, boolean>
  errors: Record<string, string>
  retry: (id?: string) => void
}

export function useDtsFieldOptions(
  fields: EvaluatedField[],
  values: Record<string, unknown>,
): DtsFieldOptionsState {
  const requests = useMemo(() => collectDtsOptionRequests(fields, values), [fields, values])
  const signature = useMemo(() => optionRequestsSignature(requests), [requests])
  const [options, setOptions] = useState<Record<string, DtsFieldOption[]>>({})
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const queueRef = useRef<DtsOptionRequestQueue | null>(null)
  const requestSignaturesRef = useRef<Record<string, string>>({})
  const requestsRef = useRef(requests)
  const [retryNonce, forceRetry] = useState(0)

  useEffect(() => {
    requestsRef.current = requests
  }, [requests])

  function getQueue(): DtsOptionRequestQueue {
    if (!queueRef.current) {
      queueRef.current = createDtsOptionRequestQueue({
        fetchOptions: arguments_ => fetchDtsFieldOptions('dependency', arguments_),
      })
    }
    return queueRef.current
  }

  useEffect(() => {
    let active = true
    const currentRequests = requestsRef.current
    const activeIds = new Set(currentRequests.map(request => request.id))
    const activeSignatures = Object.fromEntries(currentRequests.map(request => [request.id, requestSignature(request)]))
    const previousSignatures = requestSignaturesRef.current
    setOptions(prev => {
      const next: Record<string, DtsFieldOption[]> = {}
      let changed = false
      for (const [id, value] of Object.entries(prev)) {
        if (activeIds.has(id) && previousSignatures[id] === activeSignatures[id]) {
          next[id] = value
        } else {
          changed = true
        }
      }
      return changed ? next : prev
    })
    requestSignaturesRef.current = activeSignatures
    setLoading(Object.fromEntries(currentRequests.map(request => [request.id, true])))
    setErrors({})

    for (const request of currentRequests) {
      const promise = getQueue().enqueue(request)
      const signature = requestSignature(request)

      void promise.then(result => {
        if (!active || requestSignaturesRef.current[request.id] !== signature) return
        setOptions(prev => ({ ...prev, [request.id]: result }))
        setErrors(prev => ({ ...prev, [request.id]: '' }))
        setLoading(prev => ({ ...prev, [request.id]: false }))
      }).catch(error => {
        if (!active || requestSignaturesRef.current[request.id] !== signature) return
        setErrors(prev => ({
          ...prev,
          [request.id]: error instanceof Error ? error.message : '选项获取失败',
        }))
        setLoading(prev => ({ ...prev, [request.id]: false }))
      })
    }

    return () => {
      active = false
    }
    // Keep effect runs tied to the stable business signature rather than the
    // identity of derived arrays or caller-provided value objects.
  }, [signature, retryNonce])

  const retry = useCallback((id?: string) => {
    setErrors(prev => {
      if (!id) return {}
      const next = { ...prev }
      delete next[id]
      return next
    })
    forceRetry(current => current + 1)
  }, [])

  return { options, loading, errors, retry }
}
