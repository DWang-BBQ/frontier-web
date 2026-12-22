import { buildDependencyArguments, hasCompleteDependencyParentValues, type EvaluatedField } from './engine.ts'
import type { DtsCascadeItem, DtsFieldOption } from './types.ts'

export interface DtsOptionRequest {
  id: string
  fieldKey: string
  parentValues: unknown[]
  selected: string
  productType: string
  arguments: Record<string, unknown>
}

export function resolveDependencyValue(
  parent: string,
  values: Record<string, unknown>,
  fields: EvaluatedField[],
): unknown {
  const own = Object.hasOwn(values, parent) ? values[parent] : undefined
  // Edited composites take precedence over flat values from the original response.

  for (const field of fields) {
    if (field.control !== 'cascade') continue
    const value = values[field.fieldId]
    if (!Array.isArray(value)) continue
    const item = (value as DtsCascadeItem[]).find(candidate => candidate?.key === parent)
    if (item) return item.value ?? null
  }
  return own
}

function dependencyParents(field: EvaluatedField): string[][] {
  if (field.control === 'select') return field.dependencyParentFields ? [field.dependencyParentFields] : []
  if (field.control !== 'cascade' || !field.cascadeDependencies) return []
  return Object.values(field.cascadeDependencies).map(dependency => dependency.parentFields)
}

export function collectDtsOptionRequests(
  fields: EvaluatedField[],
  values: Record<string, unknown>,
): DtsOptionRequest[] {
  const requests: DtsOptionRequest[] = []

  for (const field of fields) {
    if (field.hidden || field.options?.length) continue

    if (field.control === 'select' && field.dependencyParentFields?.length) {
      const parentValues = field.dependencyParentFields.map(parent => resolveDependencyValue(parent, values, fields))
      if (!hasCompleteDependencyParentValues(field.dependencyParentFields, parentValues)) continue
      const productType = field.cfSearcherType || 'PBI'
      requests.push({
        id: field.fieldId,
        fieldKey: field.fieldId,
        parentValues,
        selected: '',
        productType,
        arguments: buildDependencyArguments(field.fieldId, field.dependencyParentFields, parentValues, productType, ''),
      })
      continue
    }

    if (field.control !== 'cascade' || !field.cascadeDependencies) continue
    const current = Array.isArray(values[field.fieldId]) ? values[field.fieldId] as DtsCascadeItem[] : []

    for (const [levelKey, dependency] of Object.entries(field.cascadeDependencies)) {
      const parentFields = dependency.parentFields
      const parentValues = parentFields.map(parent => resolveDependencyValue(parent, values, fields))
      if (!hasCompleteDependencyParentValues(parentFields, parentValues)) continue
      const selected = current.find(item => item.key === levelKey)?.value ?? ''
      const productType = dependency.productType || 'PBI'
      requests.push({
        id: `${field.fieldId}.${levelKey}`,
        fieldKey: levelKey,
        parentValues,
        selected: String(selected),
        productType,
        arguments: buildDependencyArguments(levelKey, parentFields, parentValues, productType, String(selected)),
      })
    }
  }

  return requests
}

export function requestSignature(request: DtsOptionRequest): string {
  return JSON.stringify([
    request.fieldKey,
    request.parentValues,
    request.selected,
    request.productType,
    request.arguments?.arg1,
  ])
}

export function filterDtsOptions(options: DtsFieldOption[], query: string): DtsFieldOption[] {
  const clean = query.trim().toLowerCase()
  if (!clean) return options
  return options.filter(option =>
    option.label.toLowerCase().includes(clean) || option.key.toLowerCase().includes(clean),
  )
}

export function optionRequestsSignature(requests: DtsOptionRequest[]): string {
  return JSON.stringify(requests.map(request => [request.id, requestSignature(request)]))
}

function clearCascadeValue(field: EvaluatedField): DtsCascadeItem[] {
  const keys = field.cascadeKeys ?? []
  return keys.map(key => ({ key, value: null }))
}

export function pruneDependentValues(
  fields: EvaluatedField[],
  values: Record<string, unknown>,
  changedFieldId: string,
): Record<string, unknown> {
  const changedField = fields.find(field => field.fieldId === changedFieldId)
  const changedKeys = new Set<string>([changedFieldId])
  if (changedField?.cascadeKeys) {
    for (const key of changedField.cascadeKeys) changedKeys.add(key)
  }

  const next = { ...values }
  const queue = [...changedKeys]
  const processed = new Set<string>()
  while (queue.length) {
    const changedKey = queue.shift()
    if (!changedKey) continue
    for (const field of fields) {
      if (field.fieldId === changedFieldId || processed.has(field.fieldId)) continue
      const parents = dependencyParents(field)
      if (!parents.some(parentList => parentList.some(parent => parent === changedKey))) continue

      processed.add(field.fieldId)
      queue.push(field.fieldId)
      if (field.control === 'cascade') {
        next[field.fieldId] = clearCascadeValue(field)
        for (const key of field.cascadeKeys ?? []) queue.push(key)
      } else if (field.control === 'select') {
        next[field.fieldId] = ''
      }
    }
  }
  // Relation rules can also reference the individual leaf keys.
  for (const id of [changedFieldId, ...processed]) {
    const field = fields.find(candidate => candidate.fieldId === id)
    const items = next[id]
    if (field?.control !== 'cascade' || !Array.isArray(items)) continue
    for (const key of field.cascadeKeys ?? []) next[key] = items.find(item => item?.key === key)?.value ?? null
  }
  return next
}

export function normalizeDependencyOptions(result: unknown): DtsFieldOption[] {
  if (!Array.isArray(result)) return []
  return result
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && item.key != null)
    .map(item => ({
      key: String(item.key),
      label: String(item.name ?? item.nameCn ?? item.label ?? item.key),
    }))
}
