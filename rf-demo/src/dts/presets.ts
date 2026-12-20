import { sanitizeDtsHtml, stripHtmlText, textParagraph } from './html.ts'
import { DTS_TEMPLATES } from './templates.ts'
import type { EvaluatedField } from './engine.ts'

// Only editorial content belongs to a reusable template. Never import an assignment,
// a decision, an attachment or an entire ticket as the next transition payload.
export const BODY_FIELDS = {
  sReasonAnalysis: '原因分析',
  sAchieveDescibe: '实现说明',
  sModifyDocument: '修改文件清单',
  sHandleSuggest: '处理意见',
  sTestReport: '开发人员测试报告',
  sTestSuggest: '测试建议与澄清',
}
export type BodyField = keyof typeof BODY_FIELDS
export const bodyIds = Object.keys(BODY_FIELDS) as BodyField[]
export type TemplateValues = Partial<Record<BodyField, string>>
export interface DtsPreset {
  name: string
  nodeCode: string
  values: TemplateValues
}

export const builtInPreset: DtsPreset = {
  name: '通用填写提纲',
  nodeCode: 'DTS009',
  values: Object.fromEntries(Object.values(DTS_TEMPLATES).map(t => [t.fieldId, t.isHtml ? t.html : t.plainText])),
}

export function isRichBody(id: BodyField) {
  return id === 'sReasonAnalysis' || id === 'sAchieveDescibe' || id === 'sTestReport'
}

// Keep only structural markup. Even malformed markup must not load a resource
// or inject a screenshot into the evidence check.
export function templateHtml(raw: string) {
  if (!raw) return ''
  if (!/<[a-z][^>]*>/i.test(raw)) {
    return raw.split(/\r?\n/).map(line => line ? textParagraph(line) : '<p><br></p>').join('')
  }
  return sanitizeDtsHtml(raw)
    .replace(/<\/?a\b[^>]*>|<img\b[^>]*>/gi, '')
    .replace(/<(?!\/?(?:p|br|div|span|strong|b|em|i|u|s|ul|ol|li|blockquote|pre|code|h[1-6]|hr|table|thead|tbody|tr|t[hd](?: (?:rowspan|colspan)="\d{1,3}")*)>)/gi, '&lt;')
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function readPreset(input: unknown, nodeCode: string, fallbackName = ''): DtsPreset {
  if (!record(input)) throw new Error('请选择一个 JSON 模板对象。')
  const node = record(input.currentNodeData) ? input.currentNodeData : input
  const source = node.initialValues ?? input.values ?? input.dtsInfo ?? input
  if (!record(source)) throw new Error('未找到模板字段。')
  const scope = input.nodeCode ?? input.currentNodeCode ?? node.nodeCode
  if (scope && scope !== nodeCode) throw new Error('该模板不适用当前节点。')
  const name = (typeof input.name === 'string' ? input.name : fallbackName).trim()
  if (!name || name.length > 80) throw new Error('请填写 1 至 80 字的模板名称。')
  const values: TemplateValues = {}
  for (const id of bodyIds) {
    const value = source[id]
    if (value == null || value === '') continue
    if (typeof value !== 'string') throw new Error(BODY_FIELDS[id] + '需要文本或 HTML。')
    if (!value.trim()) continue
    const clean = isRichBody(id) ? templateHtml(value) : /<(?:p|div|br|table|span)\b/i.test(value) ? stripHtmlText(value) : value
    if (isRichBody(id) ? stripHtmlText(clean) : clean.trim()) values[id] = clean
  }
  if (!Object.keys(values).length) throw new Error('请至少填写一项走单正文模板。')
  return { name, nodeCode, values }
}

export function presetPatch(preset: DtsPreset, nodeCode: string, fields: EvaluatedField[], values: Record<string, unknown>) {
  const patch: TemplateValues = {}
  if (preset.nodeCode !== nodeCode) return patch
  for (const id of bodyIds) {
    const field = fields.find(f => f.fieldId === id)
    const next = preset.values[id]
    if (!next || !field || field.hidden || field.readonly || field.editable === false || field.hasUnresolvedRelation) continue
    if (!['richtext', 'multiline', 'text'].includes(field.control)) continue
    const current = values[id]
    if (current != null) {
      if (typeof current !== 'string') continue
      if (field.control === 'richtext' ? stripHtmlText(current) || /<(?:img|table|hr)\b/i.test(current) : current.trim()) continue
    }
    patch[id] = field.control === 'richtext'
      ? isRichBody(id) ? next : templateHtml(next)
      : isRichBody(id) ? stripHtmlText(next) : next
  }
  return patch
}

export function presetStorageKey(nodeCode: string) {
  return 'frontier.dts.templates.v1.' + nodeCode
}

export function loadPresets(nodeCode: string): DtsPreset[] {
  const data: unknown = JSON.parse(localStorage.getItem(presetStorageKey(nodeCode)) || '[]')
  if (!Array.isArray(data)) throw new Error('本地模板列表格式异常。')
  return data.map(item => readPreset(item, nodeCode))
}
