import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { INITIAL_TASKS } from '../src/data.ts'
import { restoreWork } from '../src/tracking.ts'
import { dtsTicketToTask, mapDtsStatus, mergeDtsTasks } from '../src/dts/api.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = file => readFileSync(path.resolve(here, file), 'utf8')

test('DT 基线：前端必须真实调用后端 /api/dt，而不是本地模拟', () => {
  const page = read('../src/dt/DtPage.tsx')
  assert.match(page, /useDt\(\)/)
  assert.match(page, /await dt\.launch\(/)
  assert.doesNotMatch(page, /buildSimulatedReport\(/)
})

test('DT 基线：前端 API 层必须指向后端 /api/dt', () => {
  const api = read('../src/dt/api.ts')
  assert.match(api, /export const dtApi = '\/api\/dt'/)
  assert.match(api, /fetch\(dtApi \+/)
})

test('DT 基线：Vite 必须把 /api/dt 和 /api/dts 代理到后端', () => {
  const vite = read('../vite.config.ts')
  assert.match(vite, /dts\|dt/)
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
