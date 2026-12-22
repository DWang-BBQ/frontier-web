import { describe, expect, it } from 'vitest'
import { evaluateFields, mergeDraftValues, serializeDtsPayload } from './engine'
import { getOfflineDtsTransitionConfig } from './fixtures'

describe('DTS draft restoration', () => {
  it('round-trips a real draft through serialize, merge, and serialize again', () => {
    const config = getOfflineDtsTransitionConfig('DTS2026110300546')
    if (!config) throw new Error('offline DTS fixture is missing')

    const draft = config.draft
    if (!draft) throw new Error('offline DTS draft is missing')

    const draftValues = draft.values
    if (!draftValues) throw new Error('offline DTS draft values are missing')

    const fields = evaluateFields(config.fields, draftValues)
    const first = serializeDtsPayload(
      fields,
      draftValues,
      config.initialValues,
      config.events[0],
      { draft: true },
    )

    const restored = mergeDraftValues(
      config.initialValues,
      { ...draft, values: first.dtsInfo },
      config.currentNodeCode,
      config.currentHandler,
    )
    expect(restored.applied).toBe(true)
    expect(restored.values.bIsNoModify).toBe(false)

    const restoredFields = evaluateFields(config.fields, restored.values)
    const second = serializeDtsPayload(
      restoredFields,
      restored.values,
      config.initialValues,
      config.events[0],
      { draft: true },
    )
    expect(second.dtsInfo).toEqual(first.dtsInfo)
    expect(second.dtsInfo._defectCauseCategory).toEqual(first.dtsInfo._defectCauseCategory)
  })
})
