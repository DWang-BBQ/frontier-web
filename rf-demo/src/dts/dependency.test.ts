import { describe, expect, it } from 'vitest'
import { resolveDependencyValue } from './dependency'
import type { EvaluatedField } from './engine'

const cascadeField: EvaluatedField = {
  fieldId: '_defectCauseCategory',
  label: '问题根源对象（级联）',
  section: 'locate',
  control: 'cascade',
  required: true,
  hidden: false,
  options: [],
  hasUnresolvedRelation: false,
  cascadeKeys: ['uQbiOriginObjectBigClass', 'uQbiOriginObjectSmallClass'],
}

describe('DTS dependency values', () => {
  it('resolves cross-cascade parent values and preserves false and zero', () => {
    const values = {
      _defectCauseCategory: [
        { key: 'uQbiOriginObjectBigClass', value: 'HW001' },
        { key: 'uQbiOriginObjectSmallClass', value: 'BIOS001' },
      ],
      zeroParent: 0,
      falseParent: false,
    }

    expect(resolveDependencyValue('uQbiOriginObjectSmallClass', values, [cascadeField])).toBe('BIOS001')
    expect(resolveDependencyValue('zeroParent', values, [cascadeField])).toBe(0)
    expect(resolveDependencyValue('falseParent', values, [cascadeField])).toBe(false)
    expect(resolveDependencyValue('missing', values, [cascadeField])).toBeUndefined()
  })
})
