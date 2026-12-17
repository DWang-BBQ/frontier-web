import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  STEPS, applyExampleChat, blockingQuestions, nextStep, refreshExampleStep, renderMarkdown, sampleRun, stepOutline,
} from '../src/sdd/model.ts'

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
  assert.deepEqual(outline(sampleRun), ['sec-oq', 'sec-delta', 'sec-raw', 'sec-ac', 'sec-scope'])
  const answered = applyExampleChat(sampleRun, 'spec', 'revise', '返回 ERR_IPC_CONFLICT')
  assert.deepEqual(outline(answered), ['sec-answers', 'sec-delta', 'sec-raw', 'sec-ac', 'sec-scope'])
  assert.equal(stepOutline(sampleRun, 'spec')[0].alert, true)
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
