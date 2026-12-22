import { normalizeDependencyOptions, requestSignature, type DtsOptionRequest } from './dependency.ts'
import type { DtsFieldOption } from './types.ts'

export interface DtsOptionRequestQueueOptions {
  fetchOptions: (arguments_: Record<string, unknown>) => Promise<unknown>
  concurrency?: number
  maxRateLimitRetries?: number
  initialRetryDelayMs?: number
  sleep?: (delayMs: number) => Promise<void>
}

export interface DtsOptionRequestQueue {
  enqueue: (request: DtsOptionRequest) => Promise<DtsFieldOption[]>
}

export function isRateLimitError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const status = (error as Error & { status?: number }).status
  if (status !== undefined) return status === 429
  return /\bHTTP\s*429\b/i.test(error.message)
}

const defaultSleep = (delayMs: number) => new Promise<void>(resolve => setTimeout(resolve, delayMs))

export function createDtsOptionRequestQueue({
  fetchOptions,
  concurrency = 1,
  maxRateLimitRetries = 2,
  initialRetryDelayMs = 500,
  sleep = defaultSleep,
}: DtsOptionRequestQueueOptions): DtsOptionRequestQueue {
  const cache = new Map<string, Promise<DtsFieldOption[]>>()
  const pending: Array<() => Promise<DtsFieldOption[]>> = []
  let activeCount = 0

  function drain() {
    while (activeCount < concurrency && pending.length) {
      const task = pending.shift()
      if (!task) return
      activeCount += 1
      void task()
    }
  }

  return {
    enqueue(request) {
      const key = requestSignature(request)
      const cached = cache.get(key)
      if (cached) return cached

      let resolveResult: (result: DtsFieldOption[]) => void
      let rejectResult: (reason?: unknown) => void
      const promise = new Promise<DtsFieldOption[]>((resolve, reject) => {
        resolveResult = resolve
        rejectResult = reject
      })
      cache.set(key, promise)
      promise.catch(() => cache.delete(key))

      pending.push(async () => {
        for (let attempt = 0; ; attempt += 1) {
          try {
            const result = await fetchOptions(request.arguments)
            const options = normalizeDependencyOptions(result)
            activeCount -= 1
            drain()
            resolveResult(options)
            return options
          } catch (error) {
            if (attempt >= maxRateLimitRetries || !isRateLimitError(error)) {
              activeCount -= 1
              drain()
              rejectResult(error)
              return []
            }
            await sleep(initialRetryDelayMs * 2 ** attempt)
          }
        }
      })
      drain()
      return promise
    },
  }
}
