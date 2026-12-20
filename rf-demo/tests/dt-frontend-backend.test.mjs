import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { INITIAL_TASKS } from '../src/data.ts'
import { restoreWork } from '../src/tracking.ts'
import { dtRerun } from '../src/dt/api.ts'
import { dtsReferences, reviewDt } from '../src/dt/evidence.ts'
import { textParagraph } from '../src/dts/html.ts'
import { evaluateGate, renderDtMarkdown, reproCommand, sampleBlockedDt } from '../src/dt/model.ts'
import { dtsTicketToTask, mapDtsStatus, mergeDtsTasks } from '../src/dts/api.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = file => readFileSync(path.resolve(here, file), 'utf8')

test('DT 基线：前端必须真实调用后端 /api/dt，而不是本地模拟', () => {
  const page = read('../src/dt/DtPage.tsx')
  const app = read('../src/App.tsx')
  assert.match(app, /const dt = useDt\(\)/)
  assert.match(app, /<DtPage [^>]*dt=\{dt\}/)
  assert.match(page, /await dt\.launch\(/)
  assert.doesNotMatch(page, /buildSimulatedReport\(/)
})

test('DT 基线：前端 API 层必须指向后端 /api/dt', () => {
  const api = read('../src/dt/api.ts')
  assert.match(api, /export const dtApi = '\/api\/dt'/)
  assert.match(api, /fetch\(dtApi \+/)
})

test('DT 重跑只允许原项目，未配置或忙碌时不产生执行参数', () => {
  const report = { project: 'Lab/A', branch: 'main', task_id: 'DTS001' }
  const projects = { 'Lab/B': { available: true } }
  assert.equal(dtRerun(report, projects).input, undefined)
  assert.match(dtRerun(report, projects).hint, /Lab\/A/)
  projects['Lab/A'] = { available: true, busy: true }
  assert.equal(dtRerun(report, projects).input, undefined)
  projects['Lab/A'].busy = false
  assert.deepEqual(dtRerun(report, projects).input, report)
})

test('DT 全跳过无法放行，混合通过与跳过时仅统计实际通过数', () => {
  const skipped = evaluateGate([{ status: 'skipped' }], [], [{ id: 'R1', blocking: true, passed: false }])
  assert.equal(skipped.verdict, 'BLOCK')
  assert.equal(skipped.blockingReasons.length, 1)
  const mixed = evaluateGate([{ status: 'passed' }, { status: 'skipped' }], [], [])
  assert.equal(mixed.verdict, 'PASS')
  assert.equal(mixed.passed, 1)
})

test('DT 远端报告仅引用实际数据，未采集、旧版报告与异常退出不伪造通过或复现命令', () => {
  const item = { ...sampleBlockedDt.cases[0], chip: 'remote-linux', id: 'Radio.Gain/1', file: '', line: 0 }
  const report = {
    ...sampleBlockedDt, cases: [item], chips: ['remote-linux'], coverage: [],
    rules: [{ id: 'R2', label: '增量行覆盖率', actual: '未采集', threshold: '不阻断', passed: null, note: '无数据' }],
  }
  const md = renderDtMarkdown(report)
  assert.match(md, /增量覆盖率：未采集/)
  assert.match(md, /未评估/)
  assert.doesNotMatch(md, /行覆盖 0%|:0`|--chip 8211/)
  assert.match(md, /taihang_test --gtest_filter=Radio\.Gain\/1/)
  assert.equal(reproCommand(report, { ...item, id: 'RemoteExecution.AbnormalExit' }), '')
  assert.equal(reproCommand(report, { ...item, id: 'invalid name' }), '')
  assert.match(renderDtMarkdown({ ...report, verdict: 'PASS' }), /旧版报告未核验/)
})

test('DT 基线：Vite 必须把 /api/dt 和 /api/dts 代理到后端', () => {
  const vite = read('../vite.config.ts')
  assert.match(vite, /dts\|dt/)
})

test('同版本引用无需填写 MR 链接，按站点、单号、项目和完整 SHA 匹配，不回退到旧结果', () => {
  const host = 'codehub.example.com'
  const review = { id: 'r1', host, project: 'lab/repo', iid: 3, task: 'DTS01', head: 'a'.repeat(40),
    stale: false, status: 'completed', recommendation: 'APPROVE' }
  const dt = { id: 'dt-1', task_id: 'DTS01', project: review.project, status: 'completed',
    stats: { commit_sha: review.head, exit_code: 0, workspace_dirty: false, verdict: 'PASS',
      passed: 12, skipped: 1, failed: 0, total: 13 } }
  const refs = (reviews, runs) => dtsReferences('DTS01', { host, runs: reviews }, runs)
  assert.equal(reviewDt(review, [dt]).verified, true)
  const result = refs([review, review], [dt])
  assert.equal(result.length, 1)
  assert.match(result[0].text, /12 条通过，0 条失败，1 条跳过/)
  assert.match(result[0].text, /覆盖率未采集/)
  assert.equal(textParagraph('已执行 <b> & 1'), '<p>已执行 &lt;b&gt; &amp; 1</p>')
  assert.deepEqual(refs([{ ...review, status: 'running' }, review], [dt]), [])
  assert.deepEqual(refs([{ ...review, project: 'lab/other' }], [dt]), [])
  for (const change of [{stale:true}, {host:'other.test'}, {status:'partial'}, {recommendation:'REJECT'},
    {head:'a'.repeat(39) + 'b'}, {task:'DTS02'}]) {
    assert.deepEqual(refs([{...review,...change}], [dt]), [])
  }
  for (const patch of [{exit_code:null}, {exit_code:139}, {workspace_dirty:true}, {verdict:'BLOCK'},
    {passed:0}, {failed:1}, {commit_sha:'b'.repeat(40)}]) {
    const next = {...dt, id:'dt-2', stats:{...dt.stats, ...patch}}
    assert.deepEqual(refs([review], [next, dt]), [])
  }
  assert.deepEqual(refs([review], [{...dt, task_id:'DTS02'}]), [])
  assert.deepEqual(refs([review], [{...dt, status:'running'}, dt]), [])
})

test('DTS 同步：离线保留本地示例，在线合并时保留本地 personal 跟踪与时间线记录', () => {
  const seeded = restoreWork(INITIAL_TASKS, false)
  assert.equal(mergeDtsTasks(seeded, [], false), seeded)
  assert.ok(seeded.some(t => t.id === 'ISS-053'))

  const sampleTicket = {
    id: 'DTS20261219001',
    title: '宽带 DPD 切换后偶发告警',
    status: 'DTS005',
    statusName: '定位中',
    flowState: 'FS00',
    flowStateName: '处理中',
    severity: 'Major',
    severityName: '严重',
    product: 'RF-DPD',
    version: '27B',
    url: 'https://dts.example.com/DTS20261219001',
  }
  assert.equal(mapDtsStatus(sampleTicket), '进行中')
  assert.equal(mapDtsStatus({ ...sampleTicket, flowState: 'FS99' }), '已闭环')
  assert.equal(mapDtsStatus({ ...sampleTicket, status: 'DTS002' }), '待分诊')
  assert.equal(mapDtsStatus({ ...sampleTicket, status: 'DTS009' }), '待验证')

  const firstRemote = dtsTicketToTask(sampleTicket)
  const merged = mergeDtsTasks(seeded, [firstRemote], true)
  assert.ok(merged.some(t => t.id === 'DTS20261219001' && t.source === 'dts'))
  assert.ok(!merged.some(t => t.id === 'ISS-053'))
  assert.ok(merged.some(t => t.id === 'REQ-023'))

  // Simulate user editing local tracking fields and recording a local note/timeline entry
  const edited = merged.map(t => t.id === 'DTS20261219001' ? {
    ...t,
    personal: { ...t.personal, pin: 1, watch: true, unread: false, next: '复核日志' },
    timeline: [{ time: '2026-12-19 22:00', author: 'kuro', tag: 'DTS 模拟更新', content: '已定位' }, ...t.timeline],
  } : t)

  const refreshedRemote = dtsTicketToTask({ ...sampleTicket, status: 'DTS009', statusName: '待回归' })
  const mergedAgain = mergeDtsTasks(edited, [refreshedRemote], true)
  const updated = mergedAgain.find(t => t.id === 'DTS20261219001')
  assert.equal(updated.status, '待验证')
  assert.equal(updated.personal.pin, 1)
  assert.equal(updated.personal.watch, true)
  assert.equal(updated.personal.unread, false)
  assert.equal(updated.personal.next, '复核日志')
  assert.equal(updated.timeline.length, 2)
  assert.equal(updated.timeline[0].content, '已定位')
})
