import assert from 'node:assert/strict'
import { test } from 'node:test'
import config from '../vite.config.ts'
import { localGraphQuery, neighborsOf, sampleGraphData, sampleGraphRun } from '../src/graphify/model.ts'
import { buildSimulatedReport, evaluateGate, renderDtMarkdown, reproCommand, sampleBlockedDt, samplePassedDt } from '../src/dt/model.ts'

test('Vite proxies /api/graphify in both server and preview with loopback-only bypass', () => {
  const keys = Object.keys(config.server.proxy)
  assert.deepEqual(Object.keys(config.preview.proxy), keys)
  const matched = keys.find(k => new RegExp(k).test('/api/graphify'))
  assert.ok(matched, 'expected /api/graphify proxy rule')
  assert.ok(new RegExp(matched).test('/api/graphify/events'))
  assert.ok(!new RegExp(matched).test('/api/graphify-other'))
  assert.equal(config.server.proxy[matched].bypass({ socket: { remoteAddress: '10.0.0.5' } }), false)
})

test('Graphify offline example supports neighbors, shortest path, BFS and explain queries', () => {
  assert.equal(sampleGraphRun.status, 'completed')
  const { upstream, downstream } = neighborsOf(sampleGraphData, 'src/fsm/dpd_fsm.c')
  assert.ok(upstream.some(e => e.source === 'src/rf/rf_service.c'))
  assert.ok(downstream.some(e => e.target === 'src/dpd/dpd_lut_update.c'))

  const path = localGraphQuery(sampleGraphData, 'path', {
    source: 'src/rf/rf_service.c',
    target: 'src/hal/rf_reg.c',
  })
  assert.equal(path.found, true)
  assert.equal(path.directed, true)
  assert.equal(path.node_ids[0], 'src/rf/rf_service.c')
  assert.equal(path.node_ids.at(-1), 'src/hal/rf_reg.c')
  assert.ok(path.edges.length >= 2)

  const bfs = localGraphQuery(sampleGraphData, 'bfs', { query: 'PimcEnergyExit', depth: 1 })
  assert.ok(bfs.node_ids.includes('src/fm/pimc/pimc_exit.c'))
  assert.ok(bfs.node_ids.includes('src/hal/xhac_ipc.c'))

  const exp = localGraphQuery(sampleGraphData, 'explain', { source: 'dpd_fsm.c' })
  assert.match(exp.summary, /dpd_fsm\.c/)
})

test('DT Gate evaluation blocks on failed cases, missed coverage thresholds, or empty suites', () => {
  const blocked = evaluateGate(sampleBlockedDt.cases, sampleBlockedDt.coverage, sampleBlockedDt.rules, sampleBlockedDt.suites)
  assert.equal(blocked.verdict, 'BLOCK')
  assert.equal(blocked.failed, 1)
  assert.equal(blocked.total, 72)
  assert.ok(blocked.blockingReasons.length >= 2)

  const passed = evaluateGate(samplePassedDt.cases, samplePassedDt.coverage, samplePassedDt.rules, samplePassedDt.suites)
  assert.equal(passed.verdict, 'PASS')
  assert.equal(passed.failed, 0)
  assert.equal(passed.passed, 70)
  assert.deepEqual(passed.blockingReasons, [])

  const empty = evaluateGate([], [], [])
  assert.equal(empty.verdict, 'BLOCK')
  assert.match(empty.blockingReasons[0], /未执行/)
})

test('DT Gate Markdown report and simulated launch produce deterministic gate artifacts', () => {
  const md = renderDtMarkdown(sampleBlockedDt)
  assert.match(md, /# DT 门禁报告/)
  assert.match(md, /门禁阻断/)
  assert.match(md, /DT-004/)
  assert.match(md, /增量覆盖率明细/)

  const sim = buildSimulatedReport({
    id: 'dt-test1',
    branch: 'feat/test-branch',
    suite: 'concurrency',
    chipTarget: '8211',
    simulateFail: false,
  })
  assert.equal(sim.verdict, 'PASS')
  assert.equal(sim.branch, 'feat/test-branch')
  assert.deepEqual(sim.chips, ['8211'])
  assert.ok(sim.cases.length > 0)
  assert.match(reproCommand(sampleBlockedDt, sampleBlockedDt.cases[0]), /--case DT-004/)
})
