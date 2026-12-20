import { extractRichTextImages, stripHtmlText } from './html.ts'
import type { DtsAttachmentItem } from './types.ts'

export const HUMAN_REVIEW_FIELDS = [
  'sHandleSuggest',
  'sTestSuggest',
  'sAchieveDescibe',
  'sTestReport',
] as const

export type HumanReviewFieldId = (typeof HUMAN_REVIEW_FIELDS)[number]

export interface HumanTemplateSpec {
  fieldId: HumanReviewFieldId
  title: string
  isHtml: boolean
  plainText: string
  html: string
  skeletonHeaders: string[]
}

export const DTS_TEMPLATES: Record<HumanReviewFieldId, HumanTemplateSpec> = {
  sHandleSuggest: {
    fieldId: 'sHandleSuggest',
    title: '处理意见',
    isHtml: false,
    plainText: [
      '定位结论　[概括原因和影响范围]',
      '处理结果　[本次实际改动及合入情况]',
      '提请审核　[待审 MR、重点关注项、遗留风险]',
    ].join('\n'),
    html: '<p>定位结论　[概括原因和影响范围]</p><p>处理结果　[本次实际改动及合入情况]</p><p>提请审核　[待审 MR、重点关注项、遗留风险]</p>',
    skeletonHeaders: ['定位结论', '处理结果', '提请审核'],
  },
  sTestSuggest: {
    fieldId: 'sTestSuggest',
    title: '测试建议',
    isHtml: false,
    plainText: [
      '1、修改影响平台芯片（细化到芯片）：[填写]',
      '2、修改影响模块：[填写]',
      '3、详细测试建议：[原场景、边界条件、回归范围及通过标准]',
      '4、问题单是否和测试提单人和 TSE 澄清（尤其 TR5 后）：[据实填写]',
    ].join('\n'),
    html: '',
    skeletonHeaders: [
      '1、修改影响平台芯片（细化到芯片）：',
      '2、修改影响模块：',
      '3、详细测试建议：',
      '4、问题单是否和测试提单人和 TSE 澄清（尤其 TR5 后）：',
    ],
  },
  sAchieveDescibe: {
    fieldId: 'sAchieveDescibe',
    title: '实现说明',
    isHtml: true,
    plainText: [
      '1、具体修改点及涉及模块：[填写]',
      '2、方案评审、代码检视及 PC_LINT 情况：[填写实际结果或说明不适用原因]',
      '3、开发自验证情况：[简述，详见测试报告]',
      '4、四地拉通及配套修改情况：[填写]',
      '5、实际合入版本及 MR：[填写]',
    ].join('\n'),
    html: [
      '<p>1、具体修改点及涉及模块：[填写]</p>',
      '<p>2、方案评审、代码检视及 PC_LINT 情况：[填写实际结果或说明不适用原因]</p>',
      '<p>3、开发自验证情况：[简述，详见测试报告]</p>',
      '<p>4、四地拉通及配套修改情况：[填写]</p>',
      '<p>5、实际合入版本及 MR：[填写]</p>',
    ].join(''),
    skeletonHeaders: [
      '1、具体修改点及涉及模块：',
      '2、方案评审、代码检视及 PC_LINT 情况：',
      '3、开发自验证情况：',
      '4、四地拉通及配套修改情况：',
      '5、实际合入版本及 MR：',
    ],
  },
  sTestReport: {
    fieldId: 'sTestReport',
    title: '测试报告',
    isHtml: true,
    plainText: [
      '1、涉及版本：[本版本、低版本反合、高版本同步]',
      '2、测试环境：[软件版本、硬件型号、关键配置]',
      '3、场景与操作步骤：[逐步填写]',
      '4、预期结果与实际结果：[逐项对照，注明执行次数]',
      '5、测试结论及未覆盖项：[据实填写]',
      '6、验证材料：[在此粘贴截图，或上传并关联测试报告文档]',
    ].join('\n'),
    html: [
      '<p>1、涉及版本：[本版本、低版本反合、高版本同步]</p>',
      '<p>2、测试环境：[软件版本、硬件型号、关键配置]</p>',
      '<p>3、场景与操作步骤：[逐步填写]</p>',
      '<p>4、预期结果与实际结果：[逐项对照，注明执行次数]</p>',
      '<p>5、测试结论及未覆盖项：[据实填写]</p>',
      '<p>6、验证材料：[在此粘贴截图，或上传并关联测试报告文档]</p>',
    ].join(''),
    skeletonHeaders: [
      '1、涉及版本：',
      '2、测试环境：',
      '3、场景与操作步骤：',
      '4、预期结果与实际结果：',
      '5、测试结论及未覆盖项：',
      '6、验证材料：',
    ],
  },
}

const PLACEHOLDER_RE = /\[[^\]\n]{1,48}\]/g
const NUMBERED_PREFIX_RE = /^\s*\d+[、.．]\s*[^：:\n]{1,36}[：:]\s*/

export function isHumanReviewField(fieldId: string): fieldId is HumanReviewFieldId {
  return Object.hasOwn(DTS_TEMPLATES, fieldId)
}

export type TemplateBodies = Record<string, string[]>

function normalizedBody(value: string) {
  return stripHtmlText(value).replace(PLACEHOLDER_RE, '').replace(/[\s\u200b]+/g, '')
}

export function hasSubstantiveContent(fieldId: string, value: unknown, bodies?: TemplateBodies): boolean {
  if (typeof value !== 'string') return false
  const skeletons = bodies?.[fieldId]
  if (skeletons?.length) {
    const text = normalizedBody(value)
    if (!text || skeletons.some(body => normalizedBody(body) === text)) return false
  }
  const template = isHumanReviewField(fieldId) ? DTS_TEMPLATES[fieldId] : undefined
  const plain = template?.isHtml || /<[a-z][\s\S]*>/i.test(value) ? stripHtmlText(value) : value
  const lines = plain.split(/\r?\n/)
  for (const rawLine of lines) {
    let cleaned = rawLine.trim()
    if (!cleaned) continue
    if (template) {
      for (const header of template.skeletonHeaders) {
        if (cleaned.startsWith(header)) {
          cleaned = cleaned.slice(header.length).trim()
        }
      }
    }
    cleaned = cleaned.replace(NUMBERED_PREFIX_RE, '').replace(PLACEHOLDER_RE, '').replace(/[\s　：:、，。.-]+/g, '')
    if (cleaned.length > 0) return true
  }
  return false
}

export type HumanReviewState = 'empty' | 'pending_review' | 'confirmed'

export function humanReviewStatus(fieldId: string, value: unknown, confirmed: boolean, bodies?: TemplateBodies): HumanReviewState {
  if (!hasSubstantiveContent(fieldId, value, bodies)) return 'empty'
  return confirmed ? 'confirmed' : 'pending_review'
}

export const HUMAN_REVIEW_LABELS: Record<HumanReviewState, string> = {
  empty: '待填写',
  pending_review: '已有内容，待核对',
  confirmed: '已核对',
}

export interface TestEvidenceCheck {
  ok: boolean
  imageCount: number
  blobCount: number
  docCount: number
  hasText: boolean
  reason: string
}

export function checkTestEvidence(testReportHtml: unknown, attachments: DtsAttachmentItem[] = [], bodies?: TemplateBodies): TestEvidenceCheck {
  const html = typeof testReportHtml === 'string' ? testReportHtml : ''
  const images = extractRichTextImages(html)
  const validImages = images.filter(img => img.isRelative && !img.isBlob)
  const blobImages = images.filter(img => img.isBlob)
  const validDocs = attachments.filter(
    att => att.isTestReport && att.status !== 'uploading' && att.status !== 'failed' && Boolean(att.fileUrl) && !att.fileUrl.startsWith('blob:'),
  )
  const hasText = hasSubstantiveContent('sTestReport', html, bodies)

  if (blobImages.length > 0) {
    return {
      ok: false,
      imageCount: validImages.length,
      blobCount: blobImages.length,
      docCount: validDocs.length,
      hasText,
      reason: '测试报告包含未上传完成的临时图片（blob:），请等待上传完成或移除。',
    }
  }
  if (!hasText) {
    return {
      ok: false,
      imageCount: validImages.length,
      blobCount: 0,
      docCount: validDocs.length,
      hasText,
      reason: '请填写测试报告正文（不能仅保留模板标题或占位符）。',
    }
  }
  if (validImages.length === 0 && validDocs.length === 0) {
    return {
      ok: false,
      imageCount: 0,
      blobCount: 0,
      docCount: 0,
      hasText,
      reason: 'DTS009 有修改并提交审核时，测试报告需包含至少一张已上传的测试截图，或一份关联为测试报告的有效文档。',
    }
  }
  return {
    ok: true,
    imageCount: validImages.length,
    blobCount: 0,
    docCount: validDocs.length,
    hasText,
    reason: '',
  }
}
