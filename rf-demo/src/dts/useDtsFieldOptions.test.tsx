import { renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { EvaluatedField } from './engine'
import { useDtsFieldOptions } from './useDtsFieldOptions'

const server = setupServer(
  http.post('*/api/dts/fields/options', async ({ request }) => {
    const body = await request.json() as { arguments: { arg1: Array<{ dependencyValue: string }> } }
    const parent = body.arguments.arg1?.[0]?.dependencyValue ?? ''
    calls.push(parent)
    if (parent === 'SLOW') await new Promise(resolve => setTimeout(resolve, 30))
    return HttpResponse.json({
      kind: 'dependency',
      result: [
        { key: `dynamic-${parent}-1`, name: `动态选项 ${parent} 一` },
        { key: `dynamic-${parent}-2`, name: `动态选项 ${parent} 二` },
      ],
    })
  }),
)

let calls: string[] = []

const dynamicField: EvaluatedField = {
  fieldId: 'dynamicField',
  label: '动态选项',
  section: 'other',
  control: 'select',
  required: true,
  hidden: false,
  options: [],
  hasUnresolvedRelation: false,
  dependencyParentFields: ['parentField'],
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('useDtsFieldOptions', () => {
  it('loads dynamic options through the real DTS fields-options endpoint', async () => {
    const { result } = renderHook(() => useDtsFieldOptions([dynamicField], { parentField: 'P001' }))

    await waitFor(() => {
      expect(result.current.options.dynamicField).toEqual([
        { key: 'dynamic-P001-1', label: '动态选项 P001 一' },
        { key: 'dynamic-P001-2', label: '动态选项 P001 二' },
      ])
    })
    expect(result.current.loading.dynamicField).toBe(false)
    expect(result.current.errors.dynamicField).toBe('')
  })

  it('does not repeat equivalent requests when callers create new objects', async () => {
    calls = []
    const { result, rerender } = renderHook(
      ({ values }) => useDtsFieldOptions([dynamicField], values),
      { initialProps: { values: { parentField: 'P001' } } },
    )

    await waitFor(() => {
      expect(result.current.options.dynamicField).toEqual([
        { key: 'dynamic-P001-1', label: '动态选项 P001 一' },
        { key: 'dynamic-P001-2', label: '动态选项 P001 二' },
      ])
    })

    rerender({ values: { parentField: 'P001' } })
    rerender({ values: { parentField: 'P001' } })
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(calls).toEqual(['P001'])
    expect(result.current.loading.dynamicField).toBe(false)
  })

  it('re-requests on real parent changes and ignores slower stale responses', async () => {
    calls = []
    const { result, rerender } = renderHook(
      ({ values }) => useDtsFieldOptions([dynamicField], values),
      { initialProps: { values: { parentField: 'SLOW' } } },
    )

    await waitFor(() => expect(result.current.loading.dynamicField).toBe(true))
    rerender({ values: { parentField: 'FAST' } })

    await waitFor(() => {
      expect(result.current.options.dynamicField).toEqual([
        { key: 'dynamic-FAST-1', label: '动态选项 FAST 一' },
        { key: 'dynamic-FAST-2', label: '动态选项 FAST 二' },
      ])
    })
    await new Promise(resolve => setTimeout(resolve, 50))

    expect(result.current.options.dynamicField?.[0]?.key).toBe('dynamic-FAST-1')
    expect(result.current.loading.dynamicField).toBe(false)
    expect(calls).toEqual(['SLOW', 'FAST'])
  })
})
