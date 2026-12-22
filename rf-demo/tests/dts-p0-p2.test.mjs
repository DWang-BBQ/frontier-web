import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { builtInPreset, presetPatch, readPreset } from '../src/dts/presets.ts'
import { rememberReportFlags, restoreReportFlags } from '../src/dts/draftReports.ts'
import {
  extractLogLinks, htmlToPreviewHtml, parseMrLinks, previewHtmlToDraftHtml, sanitizeDtsHtml,
} from '../src/dts/html.ts'
import {
  checkTestEvidence, DTS_TEMPLATES, hasSubstantiveContent, humanReviewStatus,
} from '../src/dts/templates.ts'
import {
  buildDependencyArguments, displayFieldLabel, evaluateFields, formatFieldDisplayValue, hasCompleteDependencyParentValues, isFieldFilled, mergeDraftValues, serializeDtsPayload, validateTransition,
} from '../src/dts/engine.ts'
import {
  DTS009_FIELDS, getOfflineDtsDetail, getOfflineDtsTasks, getOfflineDtsTransitionConfig,
} from '../src/dts/fixtures.ts'

test('确认走单只展示业务名称，恢复无标签草稿时按父子路径查找重名键，原始提交保留编码', () => {
  const config = getOfflineDtsTransitionConfig('DTS2026110300546')
  const v = config.draft.values
  const fields = evaluateFields(config.fields, v)
  const data = serializeDtsPayload(fields, v, config.initialValues, config.events[0]).dtsInfo
  const get = id => fields.find(f => f.fieldId === id)
  const show = id => formatFieldDisplayValue(get(id), data[id])
  assert.equal(displayFieldLabel(get('bIsNoModify')), '代码修改情况')
  assert.equal(show('bIsNoModify'), '有代码修改')
  assert.equal(show('bIsNetLocation'), '否')
  assert.equal(show('GenerateByAI'), '未指定')
  assert.equal(show('sSubsystemNo'), 'RRU 软件')
  assert.equal(show('_defectCauseCategory'), '软件设计实现 › 算法逻辑与边界条件')
  assert.equal(show('_defectType'), '算法与功能实现 › 逻辑计算缺陷 › 边界/时序分支遗漏')
  assert.equal(show('pseudoUOughtQbiTrigger'), '开发自验与 DT 门禁 › 边界工况与可靠性回归 › 深度休眠/符号关断联合场景')
  assert.equal(data._defectType[1].value, data._defectType[2].value)
  assert.equal(data._defectType[2].key, 'uQbiDefectFirstSubType')
  assert.equal(data.bIsNoModify, false)
  assert.equal(data.GenerateByAI, null)
  assert.match(formatFieldDisplayValue(get('_defectType'), [{ key: 'internal', value: 'unknown' }]), /^选项名称缺失/)
})

test('仅凭文档举证时同一浏览器能恢复标记，标记不写入 DTS，不跨单据、节点或处理人', () => {
  const cfg = getOfflineDtsTransitionConfig('DTS2026110300546')
  const storage = new Map()
  const store = { setItem: (k, v) => storage.set(k, v), getItem: k => storage.get(k), removeItem: k => storage.delete(k) }
  const v = { ...cfg.draft.values, sTestReport: '<p>仅文档，30 轮测试通过</p>' }
  const fields = evaluateFields(cfg.fields, v)
  const draft = serializeDtsPayload(fields, v, cfg.initialValues, cfg.events[0], { draft: true })
  const files = draft.dtsInfo.sAttachment
  assert.equal('isTestReport' in files[0], false)
  assert.equal(rememberReportFlags(cfg, draft.attachments, store), true)
  const back = restoreReportFlags(cfg, files, store)
  assert.equal(back[0].isTestReport, true)
  assert.deepEqual(validateTransition(fields, { ...v, sAttachment: back }, cfg.events[0], {currentNodeCode: 'DTS009'}), [])
  for (const change of [{ id: 'other' }, { currentHandler: '另一位' }, { currentNodeCode: 'DTS010' }, { isDemo: false }]) {
    assert.deepEqual(restoreReportFlags({ ...cfg, ...change }, files, store), files)
  }
  assert.equal(restoreReportFlags(cfg, [{ ...files[0], isTestReport: false }], store)[0].isTestReport, false)
  assert.equal(restoreReportFlags(cfg, [{ ...files[0], fileUrl: '/other' }], store)[0].isTestReport, undefined)
  rememberReportFlags(cfg, [], store)
  assert.deepEqual(restoreReportFlags(cfg, files, store), files)
})

test('附件清空必须显式提交空数组，草稿重读时不带回初始附件', () => {
  const c = getOfflineDtsTransitionConfig('DTS2026110300546')
  const initial = c.draft.values
  const fields = evaluateFields(c.fields, initial)
  for (const draft of [true, false]) {
    const out = serializeDtsPayload(fields, { ...initial, sAttachment: [] }, initial, c.events[0], { draft })
    assert.deepEqual(out.dtsInfo.sAttachment, [])
    const restored = mergeDraftValues(initial, { ...c.draft, values: out.dtsInfo }, c.currentNodeCode, c.currentHandler)
    assert.deepEqual(restored.values.sAttachment, [])
    assert.deepEqual(restored.conflicts, ['sAttachment'])
    assert.deepEqual(out.changes.map(change => change.fieldId), ['sAttachment'])
  }
})

test('草稿保留未填的可选提纲，提交时排除，实际填写后照常提交', () => {
  const c = getOfflineDtsTransitionConfig('DTS2026110300546')
  const f = evaluateFields(c.fields, c.draft.values)
  for (const text of [builtInPreset.values.sTestSuggest, '回归范围和通过标准']) {
    const templateBodies = text === builtInPreset.values.sTestSuggest ? {} : { sTestSuggest: [text] }
    const v = { ...c.draft.values, sTestSuggest: text }
    const payload = draft => serializeDtsPayload(f, v, c.initialValues, c.events[0], { draft, templateBodies }).dtsInfo
    assert.equal(payload(true).sTestSuggest, text)
    assert.equal(Object.hasOwn(payload(false), 'sTestSuggest'), false)
    v.sTestSuggest += '\n覆盖两种平台'
    assert.equal(payload(false).sTestSuggest, v.sTestSuggest)
  }
})

test('级联及附件只比较实际提交内容，忽略展示元数据，真实改动仍提示冲突', () => {
  const c = getOfflineDtsTransitionConfig('DTS2026110300546')
  const v = c.draft.values
  const fields = evaluateFields(c.fields, v)
  const data = serializeDtsPayload(fields, v, v, c.events[0]).dtsInfo
  const merge = () => mergeDraftValues(v, { ...c.draft, values: data }, c.currentNodeCode, c.currentHandler)
  assert.deepEqual(merge().conflicts, [])
  assert.deepEqual(serializeDtsPayload(fields, data, v, c.events[0]).changes, [])
  data._defectType[2].value = 'another'
  data.sAttachment[0].fileName = '变更.pdf'
  assert.deepEqual(merge().conflicts.sort(), ['_defectType', 'sAttachment'])
})

test('仓库示例可直接导入，六项预填均不能代替实际填写', () => {
  const input = JSON.parse(readFileSync(new URL('../examples/dts-template.json', import.meta.url), 'utf8'))
  const preset = readPreset(input, 'DTS009')
  const fields = evaluateFields(DTS009_FIELDS, { bIsNoModify: false, eventNo: 'DTSE0910' })
  const patch = presetPatch(preset, 'DTS009', fields, {})
  assert.equal(Object.keys(patch).length, 6)
  assert.deepEqual(patch, input.values)
  for (const [id, value] of Object.entries(patch)) {
    const field = fields.find(f => f.fieldId === id)
    const bodies = { [id]: [value] }
    assert.equal(isFieldFilled(field, value, bodies), false, id)
    assert.equal(isFieldFilled(field, value.replace('[填写]', '已实测覆盖两个平台'), bodies), true, id)
  }
})

test('本地模板只取正文，保留编号、列表、表格与换行，清除图片和活动内容', () => {
  const raw = {
    sHandlers: '不导入', eventNo: 'DTSE0904', bIsNoModify: true, GenerateByAI: true,
    sAttachment: [{ fileUrl: '/old.png' }],
    sAchieveDescibe: '<p onclick="x()">说明</p><ol><li>模块</li></ol><script>evil()</script>',
    sTestSuggest: '1、平台\n2、澄清',
    sTestReport: '<table><tr><td colspan="2">环境</td></tr></table><img src="/old.png">',
    sReasonAnalysis: '根因\n\n验证方法',
    sModifyDocument: '修改清单',
    sHandleSuggest: '提请审核',
  }
  const preset = readPreset({ currentNodeData: { initialValues: raw } }, 'DTS009', '样例')
  assert.deepEqual(preset.values, {
    sAchieveDescibe: '<p>说明</p><ol><li>模块</li></ol>',
    sTestSuggest: raw.sTestSuggest,
    sTestReport: '<table><tr><td colspan="2">环境</td></tr></table>',
    sReasonAnalysis: '<p>根因</p><p><br></p><p>验证方法</p>',
    sModifyDocument: '修改清单', sHandleSuggest: '提请审核',
  })
  for (const input of [preset, raw, { dtsInfo: raw }, { initialValues: raw }]) {
    assert.deepEqual(readPreset(JSON.parse(JSON.stringify(input)), 'DTS009', '样例'), preset)
  }
  assert.throws(() => readPreset(preset, 'DTS010'), /节点/)
  assert.throws(() => readPreset({ name: '空', sTestReport: '<img src="/old.png">' }, 'DTS009'), /至少/)
  assert.throws(() => readPreset({ name: '错误', sTestReport: {} }, 'DTS009'), /文本/)
})

test('整单预填跳过已有草稿、图片、隐藏、只读和无法解析的字段，重复选择幂等', () => {
  const values = { eventNo: 'DTSE0910', bIsNoModify: false, sTestReport: '<img src="/test.png">', sTestSuggest: '已有澄清', sAchieveDescibe: '<p><br></p>' }
  const fields = evaluateFields(DTS009_FIELDS, values)
  const patch = presetPatch(builtInPreset, 'DTS009', fields, values)
  assert.deepEqual(Object.keys(patch).sort(), ['sAchieveDescibe', 'sHandleSuggest'])
  assert.deepEqual(presetPatch(builtInPreset, 'DTS009', fields, { ...values, ...patch }), {})
  assert.deepEqual(presetPatch(builtInPreset, 'DTS010', fields, {}), {})
  const hidden = evaluateFields(DTS009_FIELDS, { bIsNoModify: true })
  assert.deepEqual(Object.keys(presetPatch(builtInPreset, 'DTS009', hidden, {})), ['sHandleSuggest'])
  for (const flags of [{ readonly: true }, { editable: false }, { hasUnresolvedRelation: true }]) {
    assert.deepEqual(presetPatch(builtInPreset, 'DTS009', fields.map(f => ({ ...f, ...flags })), {}), {})
  }
  const cfg = getOfflineDtsTransitionConfig('DTS2026110300546')
  const merged = mergeDraftValues(cfg.initialValues, cfg.draft, cfg.currentNodeCode, cfg.currentHandler)
  assert.deepEqual(presetPatch(builtInPreset, cfg.currentNodeCode, fields, merged.values), {})
})

test('自定义模板在恢复草稿及只添加截图后仍待填写，不计入人工确认、必填或举证', () => {
  const preset = readPreset({ name: '验证提纲', sTestReport: '【复测环境】\n实测数据：[补充]', sReasonAnalysis: '根因与范围' }, 'DTS009')
  const cfg = getOfflineDtsTransitionConfig('DTS2018070500731')
  const fields = evaluateFields(cfg.fields, cfg.initialValues)
  const values = { ...cfg.initialValues, ...presetPatch(preset, 'DTS009', fields, cfg.initialValues) }
  const bodies = Object.fromEntries(Object.entries(preset.values).map(([key, value]) => [key, [value]]))
  const payload = serializeDtsPayload(fields, values, cfg.initialValues, cfg.events[0])
  assert.equal(payload.dtsInfo.sTestReport, preset.values.sTestReport)
  assert.equal(payload.dtsInfo.bIsNoModify, false)
  assert.ok(!('templateBodies' in payload.dtsInfo))
  const restored = payload.dtsInfo.sTestReport.replace('[补充]', ' ') + '<img src="/test.png">'
  assert.equal(humanReviewStatus('sTestReport', restored, true, bodies), 'empty')
  assert.equal(checkTestEvidence(restored, [], bodies).ok, false)
  assert.equal(checkTestEvidence(restored + '<p>实测 30 轮通过</p>', [], bodies).ok, true)
  const issues = validateTransition(fields, values, cfg.events[0], { currentNodeCode: 'DTS009', templateBodies: bodies })
  assert.ok(issues.some(i => i.fieldId === 'sTestReport'))
  assert.ok(issues.some(i => i.fieldId === 'sReasonAnalysis'))
})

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

test('DTS 动态下拉按字段元数据传 productType，级联层可指定当前选中父值', () => {
  assert.deepEqual(
    buildDependencyArguments('sSubsystemNo', ['sProdRNo'], ['264418000'], 'PBI'),
    {
      arg0: 'sSubsystemNo',
      arg1: [{ dependencyKey: 'sProdRNo', dependencyValue: '264418000', productType: 'PBI' }],
      arg2: '',
    },
  )

  assert.deepEqual(
    buildDependencyArguments('uQbiOriginObjectSmallClass', ['sProdNo', 'uQbiOriginObjectBigClass'], ['264417998', 'SOFTWARE'], 'DTS', 'SOFTWARE'),
    {
      arg0: 'uQbiOriginObjectSmallClass',
      arg1: [
        { dependencyKey: 'sProdNo', dependencyValue: '264417998', productType: 'DTS' },
        { dependencyKey: 'uQbiOriginObjectBigClass', dependencyValue: 'SOFTWARE', productType: 'DTS' },
      ],
      arg2: 'SOFTWARE',
    },
  )
})

test('动态下拉只在父值完整时发起依赖请求，避免 blank dependencyValue', () => {
  assert.equal(hasCompleteDependencyParentValues(['sProdRNo'], ['264418000']), true)
  assert.equal(hasCompleteDependencyParentValues(['sProdRNo'], ['']), false)
  assert.equal(hasCompleteDependencyParentValues(['sProdNo', 'uQbiDefectType'], ['264417998', '']), false)
  assert.equal(hasCompleteDependencyParentValues([], []), false)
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
