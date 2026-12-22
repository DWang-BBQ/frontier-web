import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fetchDtsFieldOptions } from './api'
import { createDtsOptionRequestQueue } from './requestQueue'

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

function request(fieldKey: string, parentValue: string) {
  return {
    id: fieldKey,
    fieldKey,
    parentValues: [parentValue],
    selected: '',
    productType: 'PBI',
    arguments: { arg0: fieldKey },
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(promiseResolve => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

describe('DTS option request queue', () => {
  it('keeps each out-of-order response mapped to its own request', async () => {
    const first = deferred<Array<{ key: string; name: string }>>()
    const second = deferred<Array<{ key: string; name: string }>>()
    const queue = createDtsOptionRequestQueue({
      concurrency: 2,
      fetchOptions: async arguments_ => {
        if (arguments_.arg0 === 'first') return first.promise
        return second.promise
      },
    })

    const firstResult = queue.enqueue(request('first', 'HW'))
    const secondResult = queue.enqueue(request('second', 'SW'))

    second.resolve([{ key: 'SW001', name: '软件选项' }])
    await expect(secondResult).resolves.toEqual([{ key: 'SW001', label: '软件选项' }])

    first.resolve([{ key: 'HW001', name: '硬件选项' }])
    await expect(firstResult).resolves.toEqual([{ key: 'HW001', label: '硬件选项' }])
  })

  it('retries an HTTP 429 response and returns normalized options', async () => {
    let calls = 0
    server.use(
      http.post('*/api/dts/fields/options', () => {
        calls += 1
        if (calls < 3) {
          return HttpResponse.json({ detail: 'Too Many Requests' }, { status: 429 })
        }
        return HttpResponse.json({
          kind: 'dependency',
          result: [{ key: 'retry-ok', name: '限流重试成功' }],
        })
      }),
    )

    const queue = createDtsOptionRequestQueue({
      fetchOptions: arguments_ => fetchDtsFieldOptions('dependency', arguments_),
      initialRetryDelayMs: 1,
      sleep: async () => {},
    })

    await expect(queue.enqueue(request('rateLimited', 'P001'))).resolves.toEqual([
      { key: 'retry-ok', label: '限流重试成功' },
    ])
    expect(calls).toBe(3)
  })
})
