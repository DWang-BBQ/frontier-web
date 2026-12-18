import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRun, advance, decide, pendingRuns, planFor, plans, progress, seedRuns, stateLabel, tools, toolGroups, verdict, workflows } from '../src/runs.ts'
import { baseFir, design, validFir } from '../src/fir.ts'
import { compareSamples, cpSets, logEntries, modules, neighbors, relativeInput } from '../src/analysis.ts'
import { report } from '../src/reports.ts'
import { suggest, resolveIntent } from '../src/planning.ts'
import { PROFILE_NAME, restoreTaskProfile } from '../src/data.ts'

test('saved tasks adopt the current profile without rewriting comments or teammates', () => {
  const task = { assignee:'林工', timeline:[
    {author:'当前用户', content:'联系林工核对数据'},
    {author:'林工'}, {author:'陈工'}, {author:'ai-code-review'},
  ] }
  const updated = restoreTaskProfile(task)
  assert.equal(updated.assignee, PROFILE_NAME)
  assert.deepEqual(updated.timeline.map(item=>item.author), [PROFILE_NAME, PROFILE_NAME, '陈工', 'ai-code-review'])
  assert.equal(updated.timeline[0].content, task.timeline[0].content)
  assert.deepEqual(restoreTaskProfile(updated), updated)
})

const start = (kind, extra = {}) => createRun('RUN-T', {
  kind, env:'local', taskId:'REQ-019', input:'test', title:kind, ...extra,
}, 0, 10)

test('Chat and Workflow recognize the same commands and preserve FIR parameters', () => {
  for (const kind of tools) {
    const shortcut = kind === 'board' ? 'ut' : kind
    assert.deepEqual(suggest('/' + shortcut), [{kind}])
  }
  assert.deepEqual(suggest('/fir 63/95 taps'), [{kind:'fir',taps:63},{kind:'fir',taps:95}])
  assert.deepEqual(suggest('/fvtool'), [{kind:'fir'}])
  assert.equal(workflows.fir, 'fvtool')
  assert.deepEqual(suggest('MCP dialog preview'), [])
})

test('only follow-ups inherit the last ticket, and an explicit ticket wins', () => {
  const previous = '对 iss-048 做 Review'
  const followup = resolveIntent('再做 DT', previous)
  assert.deepEqual(followup, {ticket:'ISS-048',intent:'ISS-048 再做 DT'})
  assert.deepEqual(suggest(followup.intent), [{kind:'dt'}])
  assert.equal(resolveIntent('同一条 DTS 查日志', followup.intent).ticket, 'ISS-048')
  assert.equal(resolveIntent('改成 REQ-012', previous).ticket, 'REQ-012')
  assert.deepEqual(resolveIntent('设计 FIR', previous), {ticket:'',intent:'设计 FIR'})
})

test('4-step SDD pauses for design approval, including after a reload or long absence', () => {
  const first = advance(start('sdd'), 100)
  assert.equal(first.phase, 'waiting')
  assert.equal(first.step, 2)
  assert.equal(plans.sdd.length, 4)
  assert.deepEqual(plans.sdd.map(s => s.output), ['需求规格.md', '详细设计.md', '变更摘要.md', 'DT用例.md'])
  const saved = JSON.parse(JSON.stringify(first))
  assert.deepEqual(advance(saved, 2000), first)
  const done = advance(decide(saved,'approve',2000), 4000)
  assert.equal(done.phase, 'done')
  assert.equal(done.step, plans.sdd.length)
  assert.equal(progress(done, 4000), 100)
})

test('cancellation and rejection never resume from a late approval', () => {
  for (const action of ['cancel','reject']) {
    const r = decide(advance(start('board'), 100),action,101)
    assert.equal(r.phase, action==='reject' ? 'rejected' : 'cancelled')
    assert.deepEqual(advance(decide(r,'approve',500),999),r)
  }
})

test('a legacy 6-step SDD run retains its original high finding verdict before release', () => {
  const r = { ...start('sdd', {taskId:'ISS-048'}), planVersion: undefined }
  const blocked = advance(decide(advance(r,100),'approve',100),999)
  assert.equal(blocked.step, 4)
  assert.equal(stateLabel(blocked),'未通过')
  assert.match(verdict(blocked), /HIGH/)
})

test('board measurement completion and RF compliance are independent', () => {
  const board = seedRuns(1_000_000_000).find(r=>r.kind==='board')
  assert.equal(board.phase,'done')
  assert.equal(stateLabel(board),'未通过')
  assert.match(verdict(board),/0.2 dB/)
})

test('failed runs keep their environment and their last completed artifact', () => {
  const r = advance(start('fir',{env:'linux',scenario:'error'}), 100)
  assert.equal(r.phase,'failed')
  assert.equal(r.step,1)
  assert.equal(r.env,'linux')
  assert.deepEqual(advance(r,500),r)
})

test('preview rejects illegal frequencies and even taps', () => {
  for(const p of [{fs:0},{cutoff:0},{cutoff:baseFir.fs/2},{taps:4},{taps:257},{taps:NaN}]) {
    assert.equal(validFir({...baseFir,...p}),false)
    assert.equal(design({...baseFir,...p}),null)
  }
})

test('a successful retry clears the old action without erasing the failure', () => {
  const failed = advance(start('review', {scenario:'error'}), 100)
  assert.deepEqual(pendingRuns([failed]), [failed])
  const next = { ...advance(start('review'), 100), id:'RUN-2', retryOf:failed.id }
  assert.deepEqual(pendingRuns([next, failed]), [])
  assert.equal(stateLabel(failed), '执行失败')
})

test('FIR preview preserves symmetry, DC gain and signed fixed-point ranges', () => {
  for (const window of ['Hamming','Blackman']) for (const bits of [12,16]) {
    const {fixed,floats,scale,response} = design({...baseFir,window,bits})
    assert.equal(fixed.length,baseFir.taps)
    assert.deepEqual(fixed,[...fixed].reverse())
    assert.ok(fixed.every(n=>Number.isInteger(n) && n>=-scale && n<scale))
    assert.ok(Math.abs(floats.reduce((a,b)=>a+b,0) - 1) < 1e-12)
    assert.equal(response.at(-1).mhz, baseFir.fs/2)
    assert.ok(response.every(r=>Number.isFinite(r.fixed) && Number.isFinite(r.float)))
  }
})

test('templates and local prompt matching lead to the same tools', () => {
  assert.deepEqual(toolGroups, [
    ['射频算法',['fir','pa','cp']], ['代码开发',['sdd','review','dt','graphify']], ['BBIT',['board','logs']],
  ])
  assert.equal(new Set(tools).size, 9)
  assert.deepEqual(suggest('查看 LMBA 供方两路输入幅度相位关系'), [{kind:'cp'}])
  assert.deepEqual(suggest('查看代码架构'), [{kind:'graphify'}])
  assert.deepEqual(suggest('射频 UT 日志分析'), [{kind:'logs'}])
  assert.deepEqual(suggest('分别做 Review 和 DT'), [{kind:'review'},{kind:'dt'}])
  assert.deepEqual(suggest('对比 63 和 95 抽头 FIR，先不上板'), [{kind:'fir',taps:63},{kind:'fir',taps:95}])
})

test('Review and DT have separate agents, failures and outputs', () => {
  const review = advance(start('review',{taskId:'ISS-048'}),100)
  const dt = advance(start('dt',{taskId:'ISS-048'}),100)
  assert.match(verdict(review),/HIGH/)
  assert.match(verdict(dt),/DT 未通过/)
  assert.doesNotMatch(JSON.stringify(planFor(review)),/DT/)
  assert.doesNotMatch(JSON.stringify(planFor(dt)),/Review/)
  assert.match(report(dt,2),/47\/48/)
  assert.doesNotMatch(report(review,2),/47\/48/)
  assert.equal(verdict(advance(start('dt'),100)),'')
})

test('an older combined review can finish and retain all four artifacts', () => {
  const old = { ...start('review'), planVersion:undefined, step:3 }
  const complete = advance(old,100)
  assert.equal(complete.step,4)
  assert.equal(progress(complete,100),100)
  assert.match(report(complete,2),/DT 结果/)
  assert.match(report(complete,3),/门禁报告/)
})

test('CP wraps phase across the +/-180 boundary and flips the reference', () => {
  assert.deepEqual(relativeInput(-3,175,-5,-175,'A'),{amplitude:-2,phase:10})
  assert.deepEqual(relativeInput(-3,175,-5,-175,'B'),{amplitude:2,phase:-10})
  assert.equal(relativeInput(1,0,1,180,'A').phase,-180)
  assert.equal(relativeInput(1,720,1,0,'A').phase,0)
  for (const selection of cpSets) {
    const a = compareSamples(selection,'A'), b = compareSamples(selection,'B')
    a.data.forEach((p,i) => {
      assert.equal(p.amplitude,-b.data[i].amplitude)
      assert.equal(p.phase,-b.data[i].phase)
    })
    const run = advance(start('cp',{analysis:{selection,reference:'B'}}),100)
    assert.match(report(run,2),/A − B/)
    assert.ok(report(run,1).includes(b.data[0].phase.toString()))
  }
})

test('Graphify navigation matches the exported architecture summary', () => {
  for(const [i,m] of modules.entries()){
    for (const j of m.deps) assert.ok(neighbors(j).upstream.includes(i))
    const run = advance(start('graphify',{analysis:{selection:m.file}}),100)
    assert.ok(report(run,2).includes(m.symbol))
    for (const j of m.deps) assert.ok(report(run,2).includes(modules[j].name))
  }
})

test('BBIT analysis keeps a snapshot of matching UT events', () => {
  const board = seedRuns(1e9).find(r=>r.kind==='board')
  assert.equal(logEntries(board.events,'ERROR','aclr').length,1)
  assert.equal(logEntries(board.events,'INFO','aclr').length,0)
  const analysis = {selection:board.id, level:'ERROR',query:'aclr', events:board.events}
  const run = advance(start('logs',{analysis}),100)
  assert.match(report(run,1),/ACLR/)
  assert.doesNotMatch(report(run,1),/WARN/)
  assert.match(report(run,2),/1 条错误/)
})
