import test from 'node:test'
import assert from 'node:assert/strict'
import {
  extractLogLinks, htmlToPreviewHtml, parseMrLinks, previewHtmlToDraftHtml, sanitizeDtsHtml,
} from '../src/dts/html.ts'
import {
  checkTestEvidence, DTS_TEMPLATES, hasSubstantiveContent, humanReviewStatus,
} from '../src/dts/templates.ts'
import {
  evaluateFields, isFieldFilled, mergeDraftValues, serializeDtsPayload, validateTransition,
} from '../src/dts/engine.ts'
import {
  DTS009_FIELDS, getOfflineDtsDetail, getOfflineDtsTasks, getOfflineDtsTransitionConfig,
} from '../src/dts/fixtures.ts'

test('DTS HTML 清洗：剔除脚本与事件属性，保留安全表格、链接和编辑器图片属性，并正确往返转换代理路径', () => {
  const dirty = [
    '<script>alert(1)</script>',
    '<p onclick="evil()">正文 <a href="javascript:alert(2)">坏链</a> <a href="https://logs.example.com/a.log">好链</a></p>',
    '<table><tr><th colspan="2">表头</th></tr><tr><td>值</td></tr></table>',
    '<img src="/202612/demo-result.png" image-id="img0" devui-editorx-image="true" onerror="boom()">',
  ].join('')

  const safe = sanitizeDtsHtml(dirty)
  assert.doesNotMatch(safe, /<script|onclick|onerror|javascript:/i)
  assert.match(safe, /href="https:\/\/logs\.example\.com\/a\.log"/)
  assert.match(safe, /target="_blank" rel="noreferrer noopener"/)
  assert.match(safe, /<table>/)
  assert.match(safe, /image-id="img0" devui-editorx-image="true"/)

  const preview = htmlToPreviewHtml(safe, 'DTS2026110300546')
  assert.match(preview, /\/api\/dts\/tickets\/DTS2026110300546\/files\?path=%2F202612%2Fdemo-result\.png/)
  assert.match(preview, /data-dts-src="\/202612\/demo-result\.png"/)

  const roundtrip = previewHtmlToDraftHtml(preview)
  assert.match(roundtrip, /src="\/202612\/demo-result\.png"/)
  assert.doesNotMatch(roundtrip, /\/api\/dts\/tickets\/|data-dts-src=/)
})

test('DTS 日志链接提取与 MR 链接解析：自动去重并保留修改清单原文', () => {
  const detail = '<p>日志见 https://logs.example.com/a.log 和 https://logs.example.com/a.log 与 https://logs.example.com/b.txt。</p>'
  const links = extractLogLinks(detail, 'https://logs.example.com/a.log', 'https://logs.example.com/c.log')
  assert.deepEqual(links.map(l => l.url), [
    'https://logs.example.com/a.log',
    'https://logs.example.com/c.log',
    'https://logs.example.com/b.txt',
  ])

  const segments = parseMrLinks('https://codehub.example.com/rf/dpd/merge_requests/321\nhttps://codehub.example.com/rf/dpd/merge_requests/322\n1、软核代码：小数时延')
  const mrs = segments.filter(s => s.type === 'mr')
  assert.deepEqual(mrs.map(m => m.label), ['MR !321', 'MR !322'])
  assert.ok(segments.some(s => s.type === 'text' && s.text.includes('小数时延')))
})

test('DTS 四项人工模板：仅模板标题、空段落或占位符绝不误判为已完成', () => {
  for (const fieldId of ['sHandleSuggest', 'sTestSuggest', 'sAchieveDescibe', 'sTestReport']) {
    const spec = DTS_TEMPLATES[fieldId]
    assert.equal(hasSubstantiveContent(fieldId, ''), false)
    assert.equal(hasSubstantiveContent(fieldId, '<p><br></p>'), false)
    assert.equal(hasSubstantiveContent(fieldId, spec.isHtml ? spec.html : spec.plainText), false)
    assert.equal(humanReviewStatus(fieldId, spec.isHtml ? spec.html : spec.plainText, true), 'empty')
  }

  const realText = '1、具体修改点及涉及模块：修复深度休眠复位流程'
  assert.equal(hasSubstantiveContent('sAchieveDescibe', `<p>${realText}</p>`), true)
  assert.equal(humanReviewStatus('sAchieveDescibe', `<p>${realText}</p>`, false), 'pending_review')
  assert.equal(humanReviewStatus('sAchieveDescibe', `<p>${realText}</p>`, true), 'confirmed')
})

test('DTS009 测试材料规则：区分有效图片、blob 临时图与标记测试报告的附件', () => {
  const onlyText = '<p>1、涉及版本：27B 主线回归 30 轮通过。</p>'
  assert.equal(checkTestEvidence(onlyText, []).ok, false)

  // Normal attachment without isTestReport does not count
  assert.equal(checkTestEvidence(onlyText, [{ fileUrl: '/202612/a.log', fileName: 'a.log' }]).ok, false)

  // Explicit test report document counts
  assert.equal(checkTestEvidence(onlyText, [{ fileUrl: '/202612/r.pdf', fileName: 'r.pdf', isTestReport: true }]).ok, true)

  // Valid uploaded relative image counts
  const withImg = onlyText + '<p><img src="/202612/ok.png" image-id="img0" devui-editorx-image="true"></p>'
  assert.equal(checkTestEvidence(withImg, []).ok, true)

  // Blob image is always blocked
  const withBlob = onlyText + '<p><img src="blob:http://localhost:5173/abc"></p>'
  assert.equal(checkTestEvidence(withBlob, [{ fileUrl: '/202612/r.pdf', fileName: 'r.pdf', isTestReport: true }]).ok, false)
})

test('DTS 动态表单引擎：联动切换、保留 false/null、草稿合并冲突识别与精确字段序列化', () => {
  const baseValues = { eventNo: 'DTSE0910', bIsNoModify: false }
  const evalModify = evaluateFields(DTS009_FIELDS, baseValues)
  assert.equal(evalModify.find(f => f.fieldId === 'sModifyDocument').hidden, false)
  assert.equal(evalModify.find(f => f.fieldId === 'sModifyDocument').required, true)

  // Switch bIsNoModify -> true hides modify/test/cascade fields
  const evalNoModify = evaluateFields(DTS009_FIELDS, { eventNo: 'DTSE0910', bIsNoModify: true })
  assert.equal(evalNoModify.find(f => f.fieldId === 'sModifyDocument').hidden, true)
  assert.equal(evalNoModify.find(f => f.fieldId === '_defectCauseCategory').hidden, true)

  // Switch eventNo -> DTSE0904 makes sAchieveDescibe optional while keeping visible
  const evalTransfer = evaluateFields(DTS009_FIELDS, { eventNo: 'DTSE0904', bIsNoModify: false })
  assert.equal(evalTransfer.find(f => f.fieldId === 'sAchieveDescibe').required, false)
  assert.equal(evalTransfer.find(f => f.fieldId === 'sAchieveDescibe').hidden, false)

  // Non-truthy filled check: false and tristate null are valid filled values
  assert.equal(isFieldFilled(evalModify.find(f => f.fieldId === 'bIsNoModify'), false), true)
  assert.equal(isFieldFilled(evalModify.find(f => f.fieldId === 'bIsNoModify'), undefined), false)
  assert.equal(isFieldFilled(evalModify.find(f => f.fieldId === 'GenerateByAI'), null), true)
  assert.equal(isFieldFilled(evalModify.find(f => f.fieldId === 'GenerateByAI'), undefined), false)

  // Draft overlay preserves false, "", null and reports conflict with initialValues
  const merged = mergeDraftValues(
    { sSubsystemNo: '1136507719', bIsNoModify: true },
    {
      source: 'remote',
      updatedAt: '2026-12-19',
      nodeCode: 'DTS009',
      handler: 'kuro 00100001',
      values: { bIsNoModify: false, GenerateByAI: null, sModuleNo: '' },
    },
    'DTS009',
    'kuro 00100001',
  )
  assert.equal(merged.applied, true)
  assert.equal(merged.values.bIsNoModify, false)
  assert.equal(merged.values.GenerateByAI, null)
  assert.equal(merged.values.sModuleNo, '')
  assert.deepEqual(merged.conflicts, ['bIsNoModify'])

  // Node mismatch prevents silent overwrite
  const mismatched = mergeDraftValues(
    { bIsNoModify: true },
    { source: 'remote', updatedAt: '2026-12-19', nodeCode: 'DTS004', handler: 'kuro', values: { bIsNoModify: false } },
    'DTS009',
    'kuro',
  )
  assert.equal(mismatched.applied, false)
  assert.equal(mismatched.values.bIsNoModify, true)
})

test('DTS 离线样例闭环：3 个 16 位单号样例完整覆盖 P0/P1/P2 验收与序列化', () => {
  const tasks = getOfflineDtsTasks()
  assert.equal(tasks.length, 3)
  assert.ok(tasks.every(t => /^DTS\d{13}$/.test(t.id)))

  // FS99 historical ticket: read-only, empty recurrenceCondition, MR links and embedded log links
  const closed = getOfflineDtsDetail('DTS2026011400970')
  assert.equal(closed.flowState, 'FS99')
  assert.equal(closed.canTransition, false)
  assert.equal(closed.recurrenceCondition, '')
  assert.ok(extractLogLinks(closed.detailDesc).length >= 2)

  // FS00 DTS009 ticket with draft passes validation and preserves cascade {key, value} + sAchieveDescibe spelling
  const cfg = getOfflineDtsTransitionConfig('DTS2026110300546')
  assert.equal(cfg.flowState, 'FS00')
  assert.equal(cfg.currentNodeCode, 'DTS009')
  assert.ok(cfg.draft)
  const merged = mergeDraftValues(cfg.initialValues, cfg.draft, cfg.currentNodeCode, cfg.currentHandler)
  const evaluated = evaluateFields(cfg.fields, merged.values)
  const event = cfg.events.find(e => e.eventNo === merged.values.eventNo)
  const issues = validateTransition(evaluated, merged.values, event, { currentNodeCode: cfg.currentNodeCode })
  assert.deepEqual(issues, [])

  const payload = serializeDtsPayload(evaluated, merged.values, cfg.initialValues, event)
  assert.equal(payload.eventNo, 'DTSE0910')
  assert.equal(payload.targetNodeNo, 'DTS010')
  assert.equal(payload.dtsInfo.bIsNoModify, false)
  assert.equal(payload.dtsInfo.GenerateByAI, null)
  assert.ok(typeof payload.dtsInfo.sAchieveDescibe === 'string')
  assert.deepEqual(payload.dtsInfo._defectCauseCategory, [
    { key: 'uQbiOriginObjectBigClass', value: '00d73ffa-37c1-4c00-8c12-15e33322d8db' },
    { key: 'uQbiOriginObjectSmallClass', value: '7a69bafe-aece-46ba-ace3-2e85ab8e8471' },
  ])
  assert.equal(payload.reportImageCount, 1)
})
