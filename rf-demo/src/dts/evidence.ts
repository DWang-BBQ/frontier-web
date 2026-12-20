import { dtsRequest, portable } from './api.ts'
import { textParagraph } from './html.ts'

export interface DtsReference {
  review_id: string
  dt_id: string
  project: string
  iid: number
  head: string
  passed: number
  skipped: number
  coverage: { R2?: string; R3?: string }
}

// The bridge returns only eligible references. Formatting and editing belong to the DTS form.
export async function fetchDtsReferences(dtsNo: string) {
  if (portable) return []
  const { references } = await dtsRequest<{ references: DtsReference[] }>(
    `/tickets/${encodeURIComponent(dtsNo)}/references`,
  )
  return references.map(ref => {
    const label = `${ref.project} !${ref.iid}`
    const text = `${label} · 提交 ${ref.head}。AI Review 建议通过。DT ${ref.passed} 条通过，0 条失败，${ref.skipped} 条跳过。增量行覆盖率${ref.coverage.R2 ?? '未采集'}，分支覆盖率${ref.coverage.R3 ?? '未采集'}。`
    return {
      id: ref.review_id + '/' + ref.dt_id,
      label: `${label} · ${ref.head.slice(0, 8)}`,
      text,
      paragraph: textParagraph(text),
    }
  })
}
