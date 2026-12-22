import { extractRichTextImages, previewHtmlToDraftHtml, stripHtmlText } from './html.ts'
import { checkTestEvidence, hasSubstantiveContent, isHumanReviewField, type TemplateBodies } from './templates.ts'
import type {
  DtsAttachmentItem,
  DtsCascadeItem,
  DtsDraftData,
  DtsEventOption,
  DtsFieldOption,
  DtsFieldSchema,
} from './types.ts'

export interface EvaluatedField extends DtsFieldSchema {
  hidden: boolean
  required: boolean
  options: DtsFieldOption[]
  hasUnresolvedRelation: boolean
}

function matchesCondition(
  when: { fieldId: string; equals?: unknown; notEquals?: unknown; in?: unknown[] },
  values: Record<string, unknown>,
): boolean {
  const actual = values[when.fieldId]
  if ('equals' in when) return actual === when.equals
  if ('notEquals' in when) return actual !== when.notEquals
  if (Array.isArray(when.in)) return when.in.includes(actual)
  return false
}

export function evaluateFields(fields: DtsFieldSchema[], values: Record<string, unknown>): EvaluatedField[] {
  return fields.map(field => {
    let hidden = Boolean(field.hidden)
    let required = Boolean(field.required)
    let options = field.options ? [...field.options] : []
    let hasUnresolvedRelation = false

    for (const rel of field.relations ?? []) {
      if (rel.unresolved) {
        hasUnresolvedRelation = true
        continue
      }
      if (matchesCondition(rel.when, values)) {
        if (typeof rel.set.hidden === 'boolean') hidden = rel.set.hidden
        if (typeof rel.set.required === 'boolean') required = rel.set.required
        if (Array.isArray(rel.set.options)) options = rel.set.options
      }
    }

    return { ...field, hidden, required, options, hasUnresolvedRelation }
  })
}

export function buildDependencyArguments(
  fieldKey: string,
  parentFields: string[],
  parentValues: unknown[],
  productType = 'PBI',
  parentValueKey = '',
): Record<string, unknown> {
  return {
    arg0: fieldKey,
    arg1: parentFields.map((parent, index) => ({
      dependencyKey: parent,
      dependencyValue: parentValues[index] ?? '',
      productType,
    })),
    arg2: parentValueKey,
  }
}

export function hasCompleteDependencyParentValues(parentFields: string[], parentValues: unknown[]): boolean {
  if (!parentFields.length) return false
  return parentFields.every((_field, index) => {
    const value = parentValues[index]
    return value !== undefined && value !== null && value !== ''
  })
}

export interface DraftMergeResult {
  values: Record<string, unknown>
  applied: boolean
  conflicts: string[]
  mismatchReason: string
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a == null || b == null) return false
  if (typeof a === 'string' && typeof b === 'string' && /<img\b/i.test(a) && /<img\b/i.test(b)) {
    return previewHtmlToDraftHtml(a) === previewHtmlToDraftHtml(b)
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    // Labels and UI-only metadata disappear in the DTS wire format.
    if (a.length !== b.length) return false
    return a.every((item, index) => {
      const other = b[index]
      if (item && other && typeof item === 'object' && typeof other === 'object') {
        if ('key' in item && 'value' in item) {
          return item.key === other.key && item.value === other.value
        }
        if ('fileUrl' in item && 'fileName' in item) {
          return item.fileUrl === other.fileUrl && item.fileName === other.fileName && item.fileSize === other.fileSize
        }
      }
      return stableEqual(item, other)
    })
  }
  if (typeof a === 'object' && typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b)
  }
  return false
}

export function mergeDraftValues(
  initialValues: Record<string, unknown>,
  draft: DtsDraftData | null | undefined,
  currentNodeCode: string,
  currentHandler: string,
): DraftMergeResult {
  const merged: Record<string, unknown> = { ...initialValues }
  if (!draft || !draft.values) {
    return { values: merged, applied: false, conflicts: [], mismatchReason: '' }
  }
  if (draft.nodeCode && currentNodeCode && draft.nodeCode !== currentNodeCode) {
    return {
      values: merged,
      applied: false,
      conflicts: [],
      mismatchReason: `草稿节点（${draft.nodeCode}）与当前节点（${currentNodeCode}）不一致，未自动覆盖。`,
    }
  }
  const conflicts: string[] = []
  for (const [key, draftVal] of Object.entries(draft.values)) {
    if (Object.hasOwn(initialValues, key) && initialValues[key] !== undefined && initialValues[key] !== '' && !stableEqual(initialValues[key], draftVal)) {
      conflicts.push(key)
    }
    // Preserve false, "", and explicit null from draft without truthy coercion
    merged[key] = draftVal
  }
  if (draft.eventNo) {
    merged.eventNo = draft.eventNo
  }
  const mismatchReason = draft.handler && currentHandler && draft.handler !== currentHandler
    ? `草稿保存人（${draft.handler}）与当前处理人（${currentHandler}）不同，请核对内容。`
    : ''
  return { values: merged, applied: true, conflicts, mismatchReason }
}

export function normalizeCascadeValues(
  fields: EvaluatedField[] | DtsFieldSchema[],
  values: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...values }
  for (const field of fields) {
    if (field.control !== 'cascade' || !field.cascadeKeys?.length) continue
    const current = next[field.fieldId]
    next[field.fieldId] = field.cascadeKeys.map(key => {
      const item = Array.isArray(current) ? current.find(entry => entry?.key === key) : undefined
      const raw = item ? item.value : next[key]
      const value = raw === undefined || raw === '' ? null : raw
      next[key] = value
      return { ...item, key, value }
    })
  }
  return next
}

export function normalizeTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 1e11) {
    return Math.trunc(value)
  }
  if (typeof value === 'string' && value.trim()) {
    if (/^\d{13}$/.test(value.trim())) return Number(value.trim())
    const parsed = Date.parse(value.trim())
    if (!Number.isNaN(parsed)) return parsed
  }
  return null
}

export function isFieldFilled(field: EvaluatedField, value: unknown, bodies?: TemplateBodies): boolean {
  if (bodies?.[field.fieldId]?.length && typeof value === 'string') {
    return hasSubstantiveContent(field.fieldId, value, bodies)
  }
  switch (field.control) {
    case 'boolean':
      return value === true || value === false
    case 'tristate':
      return value === true || value === false || value === null
    case 'cascade': {
      if (!Array.isArray(value) || value.length === 0) return false
      const items = value as DtsCascadeItem[]
      const keys = field.cascadeKeys ?? items.map(item => item.key)
      const requiredKeys = keys.filter(key => {
        const dependency = field.cascadeDependencies?.[key]
        return dependency ? dependency.required : field.required
      })
      const filledKeys = new Set(items
        .filter(item => item && typeof item.key === 'string' && item.value != null && item.value !== '')
        .map(item => item.key))
      const keysToCheck = requiredKeys.length ? requiredKeys : keys
      return keysToCheck.length > 0 && keysToCheck.every(key => filledKeys.has(key))
    }
    case 'date':
      return normalizeTimestamp(value) !== null
    case 'richtext': {
      if (typeof value !== 'string') return false
      if (isHumanReviewField(field.fieldId)) return hasSubstantiveContent(field.fieldId, value)
      return stripHtmlText(value).length > 0 || extractRichTextImages(value).some(img => !img.isBlob)
    }
    case 'multiline':
    case 'text':
    case 'handler':
    case 'select':
    case 'event': {
      if (typeof value !== 'string') return false
      if (isHumanReviewField(field.fieldId)) return hasSubstantiveContent(field.fieldId, value)
      return value.trim().length > 0
    }
    case 'attachment':
      return Array.isArray(value) && value.length > 0
    case 'unknown':
      return false
  }
}

export interface ValidationIssue {
  fieldId: string
  section: string
  message: string
}

export function validateTransition(
  fields: EvaluatedField[],
  values: Record<string, unknown>,
  event: DtsEventOption | undefined,
  options: { currentNodeCode: string; requireTestEvidence?: boolean; templateBodies?: TemplateBodies } = { currentNodeCode: '' },
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!event) {
    issues.push({ fieldId: 'eventNo', section: 'flow', message: '请选择处理方式（eventNo）。' })
  }

  for (const field of fields) {
    if (field.hasUnresolvedRelation) {
      issues.push({ fieldId: field.fieldId, section: field.section, message: `字段 ${field.label}（${field.fieldId}）存在无法解析的联动规则，已阻止提交。` })
      continue
    }
    if (field.hidden) continue
    const val = values[field.fieldId]

    if (field.control === 'unknown' && field.required) {
      issues.push({ fieldId: field.fieldId, section: field.section, message: `存在未适配的必填字段类型：${field.label}（${field.fieldId}），无法提交。` })
      continue
    }

    if (field.control === 'richtext' && typeof val === 'string') {
      if (extractRichTextImages(val).some(img => img.isBlob)) {
        issues.push({ fieldId: field.fieldId, section: field.section, message: `${field.label}包含未上传完成的临时图片（blob:），请等待上传完成或移除。` })
      }
    }

    if (field.control === 'attachment' && Array.isArray(val)) {
      const attList = val as DtsAttachmentItem[]
      if (attList.some(a => a.status === 'uploading' || a.status === 'failed' || a.fileUrl?.startsWith('blob:'))) {
        issues.push({ fieldId: field.fieldId, section: field.section, message: '存在上传中或上传失败的附件，请先重试或移除。' })
      }
    }

    const partialCascade = field.control === 'cascade' && Array.isArray(val)
      && val.some(item => item?.value != null && item.value !== '')
      && Object.values(field.cascadeDependencies ?? {}).some(level => level.required)
    if ((field.required || partialCascade) && !isFieldFilled(field, val, options.templateBodies)) {
      issues.push({ fieldId: field.fieldId, section: field.section, message: `请填写必填项：${field.label}（${field.fieldId}）。` })
    }
  }

  const shouldCheckEvidence = options.requireTestEvidence !== false
    && options.currentNodeCode === 'DTS009'
    && event?.eventNo === 'DTSE0910'
    && values.bIsNoModify === false

  if (shouldCheckEvidence) {
    const attachments = Array.isArray(values.sAttachment) ? (values.sAttachment as DtsAttachmentItem[]) : []
    const evidence = checkTestEvidence(values.sTestReport, attachments, options.templateBodies)
    if (!evidence.ok) {
      issues.push({ fieldId: 'sTestReport', section: 'test', message: evidence.reason })
    }
  }

  return issues
}

export function displayFieldLabel(field: DtsFieldSchema): string {
  if (field.fieldId === 'bIsNoModify') return '代码修改情况'
  return field.label.replace(/（级联）$/, '')
}

export function formatFieldDisplayValue(
  field: EvaluatedField,
  value: unknown,
  dynamicOptions: Record<string, DtsFieldOption[]> = {},
): string {
  if (value === undefined) return '（未填写）'
  if (value === null) return '未指定'
  if (typeof value === 'boolean') {
    if (field.fieldId === 'bIsNoModify') return value ? '无需修改代码' : '有代码修改'
    return field.booleanLabels?.[value ? 0 : 1] || (value ? '是' : '否')
  }
  if (field.control === 'cascade' && Array.isArray(value)) {
    const items = value as DtsCascadeItem[]
    // The same value can occur at multiple levels with different labels.
    let options = field.options
    const path: string[] = []
    for (const item of items) {
      if (item.value == null || item.value === '') continue
      const level = dynamicOptions[`${field.fieldId}.${item.key}`] ?? options
      const choice = level.find(option => option.key === item.value)
      path.push(choice?.label || item.label || '选项名称缺失，请核对')
      options = choice?.children ?? []
    }
    return path.join(' › ') || '未选择'
  }
  if (field.control === 'select' && typeof value === 'string') {
    if (!value) return '未选择'
    const options = dynamicOptions[field.fieldId] ?? field.options
    return options.find(option => option.key === value)?.label || '选项名称缺失，请核对'
  }
  if (field.control === 'attachment' && Array.isArray(value)) {
    return `${value.length} 个附件`
  }
  if (field.control === 'richtext' && typeof value === 'string') {
    const text = stripHtmlText(value).replace(/\s+/g, ' ').trim()
    const imgs = extractRichTextImages(value).filter(i => !i.isBlob).length
    const snippet = text.length > 80 ? text.slice(0, 80) + '…' : text
    return imgs > 0 ? `${snippet}（含 ${imgs} 张图片）` : snippet || '（空）'
  }
  if (field.control === 'date') {
    const ts = normalizeTimestamp(value)
    return ts ? new Date(ts).toISOString().slice(0, 10) : '日期无效，请核对'
  }
  const str = String(value).replace(/\s+/g, ' ').trim()
  return str.length > 100 ? str.slice(0, 100) + '…' : str || '（空）'
}

export interface SerializedChange {
  fieldId: string
  label: string
  before: string
  after: string
}

export interface SerializedTransitionPayload {
  eventNo: string
  targetNodeNo: string
  dtsInfo: Record<string, unknown>
  changes: SerializedChange[]
  reportImageCount: number
  attachments: DtsAttachmentItem[]
}

export function serializeDtsPayload(
  fields: EvaluatedField[],
  values: Record<string, unknown>,
  initialValues: Record<string, unknown>,
  event: DtsEventOption | undefined,
  options: { draft?: boolean; templateBodies?: TemplateBodies } = {},
): SerializedTransitionPayload {
  const dtsInfo: Record<string, unknown> = {}
  const changes: SerializedChange[] = []

  if (event) {
    dtsInfo.eventNo = event.eventNo
  } else if (options.draft && values.eventNo === '') {
    dtsInfo.eventNo = ''
  }

  for (const field of fields) {
    if (field.fieldId === 'eventNo') continue
    const val = values[field.fieldId]
    if (field.hidden) {
      // Preserve existing initial value for hidden fields only if protocol already had one; do not wipe silently
      if (Object.hasOwn(initialValues, field.fieldId) && initialValues[field.fieldId] !== undefined) {
        dtsInfo[field.fieldId] = initialValues[field.fieldId]
      }
      continue
    }
    if (val === undefined) continue
    // Drafts keep unfinished text. Do not send an untouched optional outline for review.
    if (!options.draft && !field.required && typeof val === 'string' && val.trim()
      && (isHumanReviewField(field.fieldId) || options.templateBodies?.[field.fieldId]?.length)
      && !hasSubstantiveContent(field.fieldId, val, options.templateBodies)
      && !(field.control === 'richtext' && extractRichTextImages(val).length)) continue

    let serialized: unknown = val
    if (field.control === 'richtext' && typeof val === 'string') {
      serialized = previewHtmlToDraftHtml(val)
    } else if (field.control === 'date') {
      serialized = normalizeTimestamp(val)
    } else if (field.control === 'boolean') {
      serialized = val === true ? true : val === false ? false : null
    } else if (field.control === 'tristate') {
      serialized = val === true ? true : val === false ? false : null
    } else if (field.control === 'cascade' && Array.isArray(val)) {
      serialized = (val as DtsCascadeItem[]).map(item => ({ key: item.key, value: item.value ?? null }))
    } else if (field.control === 'attachment' && Array.isArray(val)) {
      serialized = (val as DtsAttachmentItem[])
        .filter(att => att.status !== 'uploading' && att.status !== 'failed' && Boolean(att.fileUrl) && !att.fileUrl.startsWith('blob:'))
        .map(att => ({
          fileUrl: att.fileUrl,
          fileName: att.fileName,
          ...(att.fileSize ? { fileSize: att.fileSize } : {}),
        }))
    } else if (typeof val === 'string') {
      serialized = val.trim()
    }

    // Include required values, explicit boolean/tristate/null, and non-empty optional values
    const explicitlyCleared = field.control === 'attachment' && Array.isArray(val) && val.length === 0
    const hasSelectedCascadeValue = field.control === 'cascade' && Array.isArray(serialized)
      && (serialized as DtsCascadeItem[]).some(item => item.value !== null && item.value !== '')
    const isMeaningful = field.required || explicitlyCleared
      || typeof serialized === 'boolean'
      || serialized === null
      || (Array.isArray(serialized) && (field.control === 'cascade' ? hasSelectedCascadeValue : serialized.length > 0))
      || (typeof serialized === 'string' && serialized.length > 0)
      || typeof serialized === 'number'

    if (isMeaningful) {
      dtsInfo[field.fieldId] = serialized
    }

    const beforeVal = initialValues[field.fieldId]
    if (!stableEqual(beforeVal, val)) {
      changes.push({
        fieldId: field.fieldId,
        label: field.label,
        before: formatFieldDisplayValue(field, beforeVal),
        after: formatFieldDisplayValue(field, val),
      })
    }
  }

  const reportHtml = typeof dtsInfo.sTestReport === 'string' ? dtsInfo.sTestReport : ''
  const reportImageCount = extractRichTextImages(reportHtml).filter(img => img.isRelative && !img.isBlob).length
  const attachments = Array.isArray(values.sAttachment)
    ? (values.sAttachment as DtsAttachmentItem[]).filter(a => a.status !== 'failed' && a.status !== 'uploading')
    : []

  return {
    eventNo: event?.eventNo ?? '',
    targetNodeNo: event?.targetNodeNo ?? '',
    dtsInfo,
    changes,
    reportImageCount,
    attachments,
  }
}
