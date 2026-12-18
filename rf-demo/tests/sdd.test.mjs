import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createServer as createVite } from 'vite'
import config from '../vite.config.ts'
import { addAttachments, requirementLength } from '../src/sdd/attachments.ts'
import {
  STEPS, applyExampleChat, currentReview, needsReview, reviewExample, blockingQuestions, nextStep, refreshExampleStep, renderMarkdown, requiredStep, sampleRun, shouldFoldRequirement, stepCurrent, stepOutline,
} from '../src/sdd/model.ts'

test('Vite forwards SDD and Review bridge routes in dev and preview with original origin', async t => {
  async function listen(handler) {
    const server = createServer(handler).listen(0, '127.0.0.1')
    t.after(() => new Promise(resolve => server.close(resolve)))
    await once(server, 'listening')
    return 'http://127.0.0.1:' + server.address().port
  }
  const target = await listen(async (req, res) => {
    let body = ''
    for await (const chunk of req.setEncoding('utf8')) body += chunk
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ path: req.url, host: req.headers.host, origin: req.headers.origin,
      header: req.headers['x-frontier'], body }))
  })
  assert.deepEqual(Object.keys(config.preview.proxy), Object.keys(config.server.proxy))
  const proxy = Object.fromEntries(Object.entries(config.server.proxy).map(([key, options]) => {
    const matcher = new RegExp(key)
    if (!matcher.test('/api/sdd')) return [key, options]
    assert.ok(matcher.test('/api/reviews'))
    assert.ok(!matcher.test('/api/sdd-other'))
    assert.equal(options.target, 'http://127.0.0.1:8765')
    assert.equal(options.bypass({socket:{remoteAddress:'192.0.2.1'}}), false)
    return [key, {...options, target}]
  }))
  const vite = await createVite({ configFile: false, server: {middlewareMode:true, proxy, hmr:false, watch:null},
    optimizeDeps:{ noDiscovery:true } })
  t.after(() => vite.close())
  const origin = await listen(vite.middlewares)
  for (const path of ['/api/sdd', '/api/sdd/events', '/api/reviews', '/api/reviews/events']) {
    assert.equal((await (await fetch(origin + path)).json()).path, path)
  }
  const body = JSON.stringify({requirement:'', attachments:[{name:'需求.md', text:'仅附件拆解'}]})
  const submitted = await fetch(origin + '/api/sdd', {method:'POST', body,
    headers:{origin, 'X-Frontier':'sdd', 'Content-Type':'application/json'}})
  assert.deepEqual(await submitted.json(), {path:'/api/sdd', host:new URL(origin).host, origin, header:'sdd', body})
})

test('Requirement files preserve order, normalise line endings, and keep description separate', async () => {
  const calls = []
  const docs = await addAttachments('原始描述', [], [
    new File(['\ufeff# AR\r\n需求一'], 'plan.MD'),
    new File([Buffer.from('\ufeff需求二', 'utf16le')], 'details.md.txt'),
    new File(['placeholder'], 'dr.xlsx'),
  ], async (file, kind) => { calls.push([file.name, kind]); return 'DR-001 📡' })
  assert.deepEqual(calls, [['dr.xlsx', 'xlsx']])
  assert.deepEqual(docs.map(f => f.text), ['# AR\n需求一', '需求二', 'DR-001 📡'])
  assert.equal(requirementLength(' 原始描述 ', docs),
    Array.from('原始描述\n\n【需求附件 · plan.MD】\n# AR\n需求一\n\n【需求附件 · details.md.txt】\n需求二\n\n【需求附件 · dr.xlsx】\nDR-001 📡').length)
  assert.ok(requirementLength('', docs) > 0)
})

test('Invalid upload batches never modify existing attachments', async () => {
  const initial = [{ name:'one.md', text:'original' }]
  const add = files => addAttachments('', initial, files, async () => { throw Error('offline') })
  for (const [file, msg] of [
    [new File(['x'], 'ONE.md'), /同名/],
    [new File(['x'], 'two.exe'), /支持/],
    [new File(['x'], 'two.pdf'), /offline/],
    [new File([' '], 'two.md'), /文本/],
    [new File(['a\0b'], 'two.md'), /文本/],
    [new File([new Uint8Array([255])], 'two.txt'), /UTF-8/],
    [new File(['a'.repeat(64000)], 'two.md'), /64,000/],
  ]) await assert.rejects(add([new File(['text'], 'ok.csv'), file]), msg)
  await assert.rejects(add(Array(8).fill(new File(['a'], 'n.txt'))), /最多/)
  assert.deepEqual(initial, [{name:'one.md', text:'original'}])
})

test('SDD defines the exact 4-step pipeline and detects unresolved blocking questions', () => {
  assert.deepEqual([...STEPS], ['spec', 'design', 'code', 'dt'])
  assert.equal(nextStep('spec'), 'design')
  assert.equal(nextStep('design'), 'code')
  assert.equal(nextStep('code'), 'dt')
  assert.equal(nextStep('dt'), null)
  assert.equal(blockingQuestions(sampleRun.steps.spec.data).length, 1)
})

test('Ask mode keeps step versions and downstream freshness untouched', () => {
  const after = applyExampleChat(sampleRun, 'design', 'ask', '是否持锁调用了外部接口？')
  assert.equal(after.steps.design.version, sampleRun.steps.design.version)
  assert.equal(after.steps.code.stale, false)
  assert.equal(after.steps.dt.stale, false)
  assert.equal(after.revisions.length, 1)
  assert.equal(after.revisions[0].mode, 'ask')
  assert.match(after.revisions[0].answer, /短锁占位/)
})

test('Reading view puts unresolved questions first and keeps answered decisions accessible', () => {
  const outline = run => stepOutline(run, 'spec').map(item => item.id)
  assert.deepEqual(outline(sampleRun), ['sec-oq', 'sec-delta', 'sec-raw', 'sec-domains', 'sec-ac', 'sec-scope'])
  const answered = applyExampleChat(sampleRun, 'spec', 'revise', '返回 ERR_IPC_CONFLICT')
  assert.deepEqual(outline(answered), ['sec-answers', 'sec-delta', 'sec-raw', 'sec-domains', 'sec-ac', 'sec-scope'])
  assert.equal(stepOutline(sampleRun, 'spec')[0].alert, true)
})

test('Short plain requirements stay expanded while long or attached requirements fold by default', () => {
  assert.equal(shouldFoldRequirement(sampleRun.raw_requirement), false)
  assert.equal(shouldFoldRequirement('行1\n行2\n行3\n行4\n行5'), false)
  assert.equal(shouldFoldRequirement('行1\n行2\n行3\n行4\n行5\n行6'), true)
  assert.equal(shouldFoldRequirement('长'.repeat(321)), true)
  assert.equal(shouldFoldRequirement('简短说明', [{ name: 'spec.md', chars: 20 }]), true)
  assert.equal(shouldFoldRequirement('【需求附件 · spec.md】\n短正文'), true)
})

test('Revising an upstream step closes blockers, bumps version, and marks downstream steps stale', () => {
  const revised = applyExampleChat(sampleRun, 'spec', 'revise', '返回 ERR_IPC_CONFLICT 并记录计数')
  assert.equal(revised.steps.spec.version, 2)
  assert.equal(revised.steps.spec.data.quality_gate, 'PASS')
  assert.equal(blockingQuestions(revised.steps.spec.data).length, 0)
  assert.equal(revised.steps.design.stale, true)
  assert.equal(revised.steps.code.stale, true)
  assert.equal(revised.steps.dt.stale, true)
  assert.match(revised.steps.design.stale_reason, /v2/)

  const synced = refreshExampleStep(revised, 'design')
  assert.equal(synced.steps.design.stale, false)
  assert.equal(synced.steps.design.version, 2)
  assert.equal(synced.steps.code.stale, true)
})

test('Deterministic Markdown renderer produces clean 4-step documents in engineering review order', () => {
  const specMd = renderMarkdown(sampleRun, 'spec')
  assert.match(specMd, /关联 PR：REQ-019/)
  assert.match(renderMarkdown({...sampleRun,task_id:'ISS-048'}, 'spec'), /关联 DTS：ISS-048/)
  assert.match(specMd, /# 需求规格/)
  assert.ok(specMd.indexOf('原始需求') < specMd.indexOf('行为差分'), 'original requirement must precede behavior delta')
  assert.match(specMd, /AC-001/)
  assert.match(specMd, /Non-Goals/)
  assert.match(specMd, /源码已核实/)

  const designMd = renderMarkdown(sampleRun, 'design')
  assert.match(designMd, /# 详细设计/)
  assert.ok(
    designMd.indexOf('共享状态生命周期与并发契约') < designMd.indexOf('Final Change Points'),
    'lifecycle & anti-deadlock contract must precede Final Change Points',
  )
  assert.match(designMd, /g_auiPimcIpcFlag/)
  assert.match(designMd, /编码护栏/)

  const codeMd = renderMarkdown(sampleRun, 'code')
  assert.match(codeMd, /# 变更摘要/)
  assert.match(codeMd, /sdd\/req-019-ipc-conflict/)
  assert.match(codeMd, /范围内/)

  const dtMd = renderMarkdown(sampleRun, 'dt')
  assert.match(dtMd, /# DT 行为用例设计/)
  assert.match(dtMd, /DT-001/)
  assert.match(dtMd, /修改前行为/)
  assert.match(dtMd, /预期行为（修改后）/)
})

test('SDD requires a fresh dependency chain even for revise or an old browser snapshot', () => {
  const revised = applyExampleChat(sampleRun, 'spec', 'revise', '返回错误码')
  assert.equal(revised.status, 'waiting')
  assert.equal(requiredStep(revised, 'dt'), 'design')
  assert.equal(refreshExampleStep(revised, 'dt'), revised)
  assert.equal(applyExampleChat(revised, 'code', 'revise', '越过详设'), revised)
  revised.steps.design.stale = false
  assert.equal(stepCurrent(revised, 'design'), false)
  const design = refreshExampleStep(revised, 'design')
  assert.deepEqual(design.steps.design.based_on, { spec_v: 2 })
  assert.equal(requiredStep(design, 'dt'), 'code')
  const code = refreshExampleStep(design, 'code')
  assert.equal(requiredStep(code, 'dt'), undefined)
  const dt = refreshExampleStep(code, 'dt')
  assert.equal(dt.status, 'completed')
  assert.deepEqual(dt.steps.dt.based_on, { spec_v: 2, design_v: 2, code_v: 2 })
})

test('SDD decisions are bound to one spec version and BLOCK cannot be bypassed', () => {
  const spec = refreshExampleStep(sampleRun, 'spec')
  assert.equal(requiredStep(spec, 'design'), 'spec')
  assert.equal(refreshExampleStep(spec, 'design'), spec)
  const design = refreshExampleStep(spec, 'design', true)
  assert.equal(design.steps.design.assumptions_spec_v, spec.steps.spec.version)
  assert.equal(requiredStep(design, 'code'), undefined)
  spec.steps.spec.data.quality_gate = 'BLOCK'
  assert.equal(refreshExampleStep(spec, 'design', true), spec)
})

test('SDD cannot accept defaults in place of missing acceptance criteria', () => {
  const spec = structuredClone(sampleRun)
  spec.steps.spec.data.acceptance_criteria[0].criterion = '   '
  assert.equal(requiredStep(spec, 'dt'), 'spec')
  spec.steps.spec.data.acceptance_criteria = []
  assert.equal(refreshExampleStep(spec, 'design', true), spec)
})

test('Design review is opt-in, follows both versions and never edits the design', () => {
  assert.equal(needsReview(sampleRun), false)
  const blocked = reviewExample(sampleRun)
  assert.equal(currentReview(blocked).data.decision, 'REWORK')
  assert.equal(requiredStep(blocked, 'code'), 'design')
  assert.equal(requiredStep(blocked, 'dt'), 'design')
  assert.deepEqual(blocked.steps, sampleRun.steps)
  const revised = applyExampleChat(blocked, 'design', 'revise', 'AC-002 补充超时后重试')
  assert.equal(currentReview(revised), undefined)
  assert.equal(needsReview(revised), true)
  const checked = reviewExample(revised)
  assert.equal(currentReview(checked).data.decision, 'PASS')
  assert.equal(requiredStep(checked, 'code'), undefined)
  assert.equal(requiredStep(checked, 'dt'), 'code')
  assert.equal(checked.steps.design.version, 2)
  const synced = refreshExampleStep(refreshExampleStep(checked, 'code'), 'dt')
  const dt = synced.steps.dt.data
  const timeout = dt.cases.find(c => c.title === 'ACK 超时后重试')
  assert.ok(dt.coverage.some(c => c.ac_id === 'AC-002' && c.covered && c.case_ids.includes(timeout.id)))
  assert.equal(refreshExampleStep(synced, 'dt').steps.dt.data.cases.length, dt.cases.length)
  const asked = applyExampleChat(checked, 'design', 'ask', '为什么？')
  assert.equal(needsReview(asked), false)
  assert.equal(needsReview(applyExampleChat(asked, 'spec', 'revise', '改动规格')), true)
  assert.equal(needsReview(applyExampleChat(asked, 'design', 'revise', '调整设计')), true)
})

test('Design chapters follow the actual change and do not assert unverified DFX results', () => {
  const run = structuredClone(sampleRun)
  assert.match(renderMarkdown(run, 'spec'), /DR-001/)
  const sections = () => stepOutline(run, 'design').map(x => x.id)
  assert.ok(sections().includes('sec-architecture'))
  assert.ok(!sections().includes('sec-algorithms'))
  run.steps.design.data.algorithms = [{name:'均值', formula:'ceil(sum/N)', parameters:'N 为窗口长度', precision:'Q14 向上取整', boundaries:'N > 0'}]
  assert.ok(sections().includes('sec-algorithms'))
  const md = renderMarkdown(run, 'design')
  assert.match(md, /Q14 向上取整/)
  assert.doesNotMatch(md, /寄存器|自检无新增风险/)
})
