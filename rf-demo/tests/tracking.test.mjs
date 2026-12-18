import { test } from 'node:test'
import assert from 'node:assert/strict'
import { INITIAL_TASKS, PROFILE_NAME, restoreTaskProfile } from '../src/data.ts'
import { compare, day, finished, group, groupsFor, mine, overdue, phases, record, relate, restoreWork, stage, track } from '../src/tracking.ts'

const now = new Date(2026,11,31,23,5)
const today = day(0,now)
const pr = INITIAL_TASKS.find(t=>t.type==='REQ')
const dts = INITIAL_TASKS.find(t=>t.type==='ISS')

test('personal views survive reloading and seed demos only once without replacing existing IDs',()=>{
  const custom={...pr,id:'REQ-023',title:'本地已有的需求'}
  const first=restoreWork([...INITIAL_TASKS,custom],false)
  assert.equal(first.find(t=>t.id===custom.id).title,custom.title)
  assert.equal(new Set(first.map(t=>t.id)).size,first.length)
  assert.ok(!first.find(t=>t.id==='ISS-052').personal.related)
  first[0].personal.pin=123
  first[0].personal.watch=false
  const reloaded=restoreWork(JSON.parse(JSON.stringify(first)).map(restoreTaskProfile),true)
  assert.deepEqual(reloaded,first)
  assert.ok(first.filter(mine).every(t=>t.assignee===PROFILE_NAME && !finished(t)))
  for(const t of first) {
    assert.ok(groupsFor(t.type,false).includes(group(t,today)))
    assert.ok(groupsFor(t.type,true).includes(stage(t)))
  }
})

test('Version Plan tracks personal milestones and progress without editing the source status',()=>{
  const start=track(pr,{phase:phases.length-1})
  assert.ok(finished(start))
  assert.ok(!mine(start))
  assert.equal(record(start,'sync','不应写入','已闭环'),start)
  const after=record(start,'progress',' 验收完成 ', '已闭环',now)
  assert.equal(after.status,pr.status)
  assert.equal(after.spec,pr.spec)
  assert.equal(after.timeline[0].content,'验收完成')
  assert.equal(after.timeline[0].time,'2026-12-31 23:05')
  assert.equal(after.timeline.length,pr.timeline.length+1)
})

test('DTS notes never change the public timeline, and a confirmed status-only update is tracked',()=>{
  const start=track(dts,{drafts:{note:'私密',sync:'另一个草稿'}})
  const note=record(start,'note','私密','已闭环',now)
  assert.equal(note.timeline,start.timeline)
  assert.equal(note.status,start.status)
  assert.equal(note.personal.notes[0].text,'私密')
  assert.deepEqual(note.personal.drafts,{note:'',sync:'另一个草稿'})
  assert.equal(record(note,'sync','  ',note.status),note)
  const sent=record(note,'sync','', '已闭环',now)
  assert.ok(finished(sent))
  assert.match(sent.timeline[0].content,/→ 已闭环/)
  assert.doesNotMatch(JSON.stringify(sent.timeline),/私密|另一个草稿/)
  assert.equal(sent.personal.drafts.sync,'')
  const reopened=record(sent,'sync','回归失败','进行中',now)
  assert.ok(!finished(reopened))
  assert.match(reopened.timeline[0].content,/回归失败/)
})

test('follow-up dates, delays and pins keep deterministic groups across the year boundary',()=>{
  assert.equal(day(1,now),'2027-01-01')
  const late=track(dts,{due:day(-1,now),priority:3,wait:'测试'})
  const delayed=track(dts,{remind:day(1,now),due:today,priority:4})
  const pinned=track(dts,{pin:1})
  assert.equal(group(late,today),'等待他人')
  assert.equal(group(delayed,today),'已延后')
  assert.equal(group(delayed,day(1,now)),'到期提醒')
  assert.equal(group(pinned,today),'置顶')
  assert.ok(overdue(late,today))
  assert.ok(!overdue(delayed,today))
  assert.deepEqual([late,delayed,pinned].sort((a,b)=>compare(a,b,'priority')),[pinned,delayed,late])
  assert.deepEqual([delayed,pinned,late].sort((a,b)=>compare(a,b,'due')),[pinned,late,delayed])
})

test('cross-links are bidirectional, unique and removable',()=>{
  const tasks=[track(pr),track(dts)]
  const linked=relate(tasks,pr.id,dts.id,true)
  assert.deepEqual(linked[0].personal.related,[dts.id])
  assert.deepEqual(linked[1].personal.related,[pr.id])
  assert.deepEqual(relate(linked,pr.id,dts.id,true),linked)
  assert.ok(relate(linked,dts.id,pr.id,false).every(t=>!t.personal.related.length))
  assert.equal(relate(tasks,pr.id,'unknown',true),tasks)
  assert.equal(relate(tasks,pr.id,pr.id,true),tasks)
})
