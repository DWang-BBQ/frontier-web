import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { executeDtsTicket, fetchDtsFieldOptions, saveDtsDraft } from './api'
import { createDtsOptionRequestQueue } from './requestQueue'

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

function optionRequest(arg0: string) {
  return {
    id: arg0,
    fieldKey: arg0,
    parentValues: ['P001'],
    selected: '',
    productType: 'PBI',
    arguments: { arg0 },
  }
}

describe('DTS Bridge API status propagation', () => {
  it('propagates a simulated upstream HTTP 429 from Bridge to the frontend retry queue', async () => {
    let calls = 0
    server.use(
      http.post('*/api/dts/fields/options', () => {
        calls += 1
        if (calls < 3) return HttpResponse.text('Too Many Requests', { status: 429 })
        return HttpResponse.json({
          kind: 'dependency',
          result: [{ key: 'after-429', name: '限流恢复选项' }],
        })
      }),
    )

    const queue = createDtsOptionRequestQueue({
      fetchOptions: arguments_ => fetchDtsFieldOptions('dependency', arguments_),
      initialRetryDelayMs: 1,
      sleep: async () => {},
    })

    await expect(queue.enqueue(optionRequest('upstream-429'))).resolves.toEqual([
      { key: 'after-429', label: '限流恢复选项' },
    ])
    expect(calls).toBe(3)
  })

  it('preserves HTTP status for non-JSON, empty, and malformed JSON responses', async () => {
    server.use(
      http.post('*/api/dts/fields/options', async ({ request }) => {
        const body = await request.json() as { arguments: { arg0: string } }
        if (body.arguments.arg0 === 'plain-text') {
          return HttpResponse.text('Service Unavailable', { status: 503 })
        }
        if (body.arguments.arg0 === 'empty-body') {
          return new HttpResponse('', {
            status: 502,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new HttpResponse('{malformed', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }),
    )

    await expect(fetchDtsFieldOptions('dependency', { arg0: 'plain-text' })).rejects.toMatchObject({ status: 503 })
    await expect(fetchDtsFieldOptions('dependency', { arg0: 'empty-body' })).rejects.toMatchObject({ status: 502 })
    await expect(fetchDtsFieldOptions('dependency', { arg0: 'malformed-json' })).rejects.toMatchObject({ status: 500 })
  })

  it('does not automatically retry draft saves or formal DTS execution', async () => {
    let draftCalls = 0
    let executeCalls = 0
    server.use(
      http.post('*/api/dts/tickets/DTS-MOCK/draft', () => {
        draftCalls += 1
        return HttpResponse.json({ detail: 'Too Many Requests' }, { status: 429 })
      }),
      http.post('*/api/dts/tickets/DTS-MOCK/execute', () => {
        executeCalls += 1
        return HttpResponse.json({ detail: 'Too Many Requests' }, { status: 429 })
      }),
    )

    await expect(saveDtsDraft('DTS-MOCK', {
      eventNo: 'E001',
      targetNodeNo: 'DTS010',
      dtsInfo: {},
    })).rejects.toMatchObject({ status: 429 })
    await expect(executeDtsTicket('DTS-MOCK', {
      eventNo: 'E001',
      expectedNodeNo: 'DTS009',
      targetNodeNo: 'DTS010',
      dtsInfo: {},
    })).rejects.toMatchObject({ status: 429 })

    expect(draftCalls).toBe(1)
    expect(executeCalls).toBe(1)
  })
})
