import assert from 'node:assert/strict'
import { test } from 'node:test'
import config from '../vite.config.ts'
import { functionGraph, moduleChains, localGraphQuery, neighborsOf, sampleGraphData, sampleGraphRun } from '../src/graphify/model.ts'
import { buildSimulatedReport, evaluateGate, renderDtMarkdown, reproCommand, sampleBlockedDt, samplePassedDt } from '../src/dt/model.ts'

test('Vite proxies /api/dt, /api/dts, /api/graphify and /api/fvtool in both server and preview with loopback-only bypass', () => {
  const keys = Object.keys(config.server.proxy)
  assert.deepEqual(Object.keys(config.preview.proxy), keys)
  const matched = keys.find(k => new RegExp(k).test('/api/graphify'))
  assert.ok(matched, 'expected /api/graphify proxy rule')
  assert.ok(new RegExp(matched).test('/api/graphify/events'))
  assert.ok(new RegExp(matched).test('/api/fvtool/capabilities'))
  assert.ok(new RegExp(matched).test('/api/fvtool/design'))
  assert.ok(new RegExp(matched).test('/api/dt'))
  assert.ok(new RegExp(matched).test('/api/dt/events'))
  assert.ok(new RegExp(matched).test('/api/dts'))
  assert.ok(new RegExp(matched).test('/api/dts/tickets'))
  assert.ok(!new RegExp(matched).test('/api/dt-other'))
  assert.ok(!new RegExp(matched).test('/api/dts-other'))
  assert.ok(!new RegExp(matched).test('/api/graphify-other'))
  assert.ok(!new RegExp(matched).test('/api/fvtool-other'))
  assert.ok(config.server.fs.deny.includes('**/.dt/**'))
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
  assert.equal(blocked.blockingReasons.length, 2)
  assert.deepEqual(blocked.blockingRules.map(r => r.id), ['R3'])
  assert.deepEqual(evaluateGate([], [], sampleBlockedDt.rules, sampleBlockedDt.suites).blockingRules.map(r => r.id), ['R3'])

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
  assert.match(md, /关联 DTS：ISS-048/)
  assert.match(renderDtMarkdown({...sampleBlockedDt, task_id:''}), /PR \/ DTS：未关联/)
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

test('Simulated DT report keeps verdict, scope, logs and rules consistent across chips and suites', () => {
  const task = { id: 'ISS-048', title: '超时处理' }
  const input = { id: 'sample', branch: 'feature/verify', suite: 'full', task }
  assert.equal(buildSimulatedReport(input).verdict, 'BLOCK')
  assert.equal(buildSimulatedReport({ ...input, chipTarget: '6229' }).verdict, 'PASS')
  for (const suite of ['full', 'chip_diff', 'impact', 'concurrency']) {
    for (const chipTarget of ['all', '6229', '8211']) {
      for (const simulateFail of [true, false]) {
        const r = buildSimulatedReport({ ...input, suite, chipTarget, simulateFail })
        const stats = evaluateGate(r.cases, r.coverage, r.rules, r.suites)
        assert.equal(stats.verdict, simulateFail ? 'BLOCK' : 'PASS')
        assert.equal(r.verdict, stats.verdict)
        assert.equal(r.rules.find(rule => rule.id === 'R3').actual, stats.branchPct + '%')
        assert.equal(r.rules.find(rule => rule.id === 'R2').actual, stats.linePct + '%')
        assert.equal(r.rules.find(rule => rule.id === 'R1').actual,
          stats.passed + ' 通过 / ' + stats.failed + ' 失败 / ' + stats.skipped + ' 跳过')
        assert.ok(r.logs[0].message.includes(input.branch))
        assert.ok(r.logs.at(-1).message.includes(r.verdict))
        assert.ok(r.coverage.every(f => r.suites.some(s => s.module === f.file)))
        assert.ok(r.cases.every(c => r.suites.some(s => s.id === c.suite)))
        if (chipTarget !== 'all') {
          assert.ok(r.cases.every(c => c.chip === chipTarget))
          assert.ok(r.suites.every(s => s.chips.length === 1 && s.chips[0] === chipTarget))
        }
      }
    }
  }
})

test('function view traces exact directed steps, including same-file calls', () => {
  const graph = functionGraph(sampleGraphData)
  const path = (source, target) => localGraphQuery(graph, 'path', {source, target})
  assert.deepEqual(path('dpd_stage_coeff', 'reg_write').node_ids, ['dpd_stage_coeff', 'dpd_commit_lut_bank', 'reg_write'])
  assert.equal(path('reg_write', 'dpd_stage_coeff').found, false)
  assert.equal(path('fsm_transition', 'fsm_fallback_bypass').found, false)
  const chains = moduleChains(graph)
  assert.ok(chains.get('c1').some(n => n.id === 'dpd_stage_coeff'))
  for (const [id, chain] of chains) {
    assert.equal(new Set(chain.map(n => n.id)).size, chain.length)
    assert.ok(chain.every(n => n.community === id))
    for (let i = 1; i < chain.length; i++) {
      assert.ok(graph.edges.some(e => e.source === chain[i-1].id && e.target === chain[i].id))
    }
  }
})

test('shared sinks and file imports do not displace control functions', () => {
  const call_graph = {
    nodes: ['main', 'step', 'apply', 'log', 'aux1', 'aux2', 'aux3', 'pub'].map(id => (
      { id, label: id, source_file: id + '.c', community: 'a' }
    )),
    edges: [['main', 'step'], ['step', 'apply'], ['step', 'log'], ['aux1','log'], ['aux2','log'], ['aux3','log']]
      .map(([source,target]) => ({source,target,relation:'calls',confidence:'EXTRACTED',weight:1})),
  }
  call_graph.edges.push({source:'apply',target:'pub',relation:'imports_from',weight:100})
  const graph = functionGraph({...sampleGraphData, call_graph})
  assert.equal(graph.nodes[0].id, 'step')
  assert.equal(graph.nodes.find(n => n.id === 'log').shared, true)
  assert.deepEqual(moduleChains(graph).get('a').map(n => n.id), ['main','step','apply'])
  assert.equal(graph.edges.length, 6)
})
