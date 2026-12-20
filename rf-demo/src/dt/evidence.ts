import type { DtRunSummary } from './api.ts'
import { recommendation, type Review, type Snapshot } from '../review/model.ts'

// Both bridge snapshots are newest first. Never fall back to an older green
// run when the latest attempt for this task has failed or changed versions.
export function reviewDt(review: Review, runs: DtRunSummary[]) {
  if (review.stale || !/^[a-f0-9]{40}$/i.test(review.head)) return
  const run = runs.find(r => r.project === review.project && r.task_id === (review.task ?? ''))
  if (run?.status !== 'completed' || run.stats?.commit_sha !== review.head) return
  const stats = run.stats
  const verified = stats.verdict === 'PASS' && stats.exit_code === 0 && stats.workspace_dirty === false
    && stats.passed > 0 && stats.failed === 0 && stats.total === stats.passed + stats.skipped
  return { id: run.id, stats, verified }
}

// DTS MCP handles MR association. Local evidence never depends on the editable modification list.
export function dtsReferences(task: string, reviews: Snapshot, runs: DtRunSummary[]) {
  const seen = new Set<string>()
  const references: { id: string; label: string; text: string }[] = []
  for (const review of reviews.runs) {
    if (!task || !reviews.host || review.host !== reviews.host || review.task !== task) continue
    const label = `${review.project} !${review.iid}`
    if (seen.has(label)) continue
    seen.add(label)
    if (review.status !== 'completed' || review.stale !== false || review.recommendation !== 'APPROVE') continue
    const dt = reviewDt(review, runs)
    if (!dt?.verified) continue
    const { passed, skipped, coverage } = dt.stats
    references.push({
      id: review.id,
      label: `${label} · ${review.head.slice(0, 8)}`,
      text: `${label} · 提交 ${review.head}。AI Review ${recommendation(review)}。DT ${passed} 条通过，0 条失败，${skipped} 条跳过。增量行覆盖率${coverage?.R2 ?? '未采集'}，分支覆盖率${coverage?.R3 ?? '未采集'}。`,
    })
  }
  return references
}
