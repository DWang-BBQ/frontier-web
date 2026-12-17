import { ChevronDown, Download, ListChecks, LoaderCircle, PenLine, RotateCcw, Square } from 'lucide-react'
import { saveFile } from '../reports'
import { currentReview, REVIEW_AREAS, type SddRun, type SddStep } from './model'

interface Props {
  run: SddRun
  busy: boolean
  start: () => void
  stop: () => void
  onTrace: (step: SddStep, id: string) => void
  onRevise: (scope: string, prefill: string) => void
}

export function DesignReviewPanel({run, busy, start, stop, onTrace, onRevise}: Props) {
  const review = currentReview(run)
  const active = review?.status === 'running'
  const previous = !review ? run.design_review : undefined
  const result = review?.data
  const blocked = result?.decision === 'REWORK'
  const checks = Object.entries(REVIEW_AREAS)
  const version = `规格 v${run.steps.spec.version} · 详设 v${run.steps.design.version}`
  const demo = run.id === 'example'

  function download() {
    if (!result) return
    const rows = [`# 设计检视 · ${run.title}`, '', `${version} · 基线 ${run.git.base_sha}`,
      demo ? '离线示例' : '只读 Codex 检视', '', `**${result.decision}**　${result.summary}`, '',
      ...checks.map(([key, label]) => `- **${label}**　${result.checks[key as keyof typeof REVIEW_AREAS]}`)]
    for (const f of result.findings) {
      rows.push('', '## ' + [f.severity === 'blocker' ? '阻断' : '建议', REVIEW_AREAS[f.area], f.ac_id, f.cp_id].filter(Boolean).join(' · '),
        '', f.evidence, '', '修订建议　' + f.action)
    }
    saveFile('设计检视.md', rows.join('\n'))
  }

  return <section className="sdd-sec sdd-review" id="sec-review" aria-label="设计检视">
    <div className="sdd-review-bar">
      <ListChecks size={18}/>
      <h2>设计检视</h2>
      {result && <span data-decision={result.decision}>{blocked ? '需要修订' : '检视通过'}</span>}
      <small>{version}</small>
      {result && <button type="button" className="sdd-ghost" onClick={download} title="下载设计检视.md" aria-label="下载设计检视"><Download size={14}/></button>}
      {active ? <button type="button" className="sdd-ghost" onClick={stop}><Square size={11}/>停止检视</button>
        : <button type="button" className="sdd-ghost" disabled={busy} onClick={start}>
          {run.design_review && <RotateCcw size={13}/>}{run.design_review ? '重新检视' : '开始检视'}
        </button>}
    </div>
    {active ? <p role="status"><LoaderCircle className="sdd-spin" size={13}/>{review.stage}</p>
      : review?.error ? <p role="alert">{review.error} 请重新检视后再编码。</p>
      : previous ? <>
        <p>版本已更新，上次结论已失效。请重新检视后再编码。</p>
        {!!previous.data?.findings.length && <details className="sdd-fold">
          <summary>上次意见 · 规格 v{previous.based_on.spec_v} · 详设 v{previous.based_on.design_v}<ChevronDown size={13}/></summary>
          <div className="sdd-fold-body">
            {previous.data.findings.map((f, i) => <div key={i}>
              <strong>{[f.ac_id, f.cp_id, REVIEW_AREAS[f.area]].filter(Boolean).join(' · ')}</strong>
              <p>{f.evidence}</p><p>{f.action}</p>
            </div>)}
          </div>
        </details>}
      </>
      : !result ? <p>{demo ? '离线模拟检视。' : '由独立 Codex 会话只读核对设计。'}启用后，当前版本需通过检视才能编码。</p>
      : <>
        <p>{result.summary}</p>
        {result.findings.map((f, i) => {
          const ref = [f.ac_id, f.cp_id].filter(Boolean).join(' / ')
          return <div className="sdd-review-note" key={i}>
            <div>
              <strong>{f.severity === 'blocker' ? '阻断' : '建议'} · {REVIEW_AREAS[f.area]}</strong>
              {f.ac_id && <button type="button" className="sdd-ref-link" onClick={() => onTrace('spec', f.ac_id)}>{f.ac_id}</button>}
              {f.cp_id && <button type="button" className="sdd-ref-link" onClick={() => onTrace('design', f.cp_id)}>{f.cp_id}</button>}
              <button type="button" className="sdd-revise-btn" disabled={busy}
                onClick={() => onRevise('设计检视 · ' + REVIEW_AREAS[f.area], [ref, f.evidence, f.action].filter(Boolean).join('\n'))}>
                <PenLine size={12}/>按意见修订
              </button>
            </div>
            <p>{f.evidence}</p>
            <p>{f.action}</p>
          </div>
        })}
        <details className="sdd-fold">
          <summary>查看核对依据<ChevronDown size={13}/></summary>
          <dl className="sdd-kv">{checks.map(([key, label]) => <div style={{display:'contents'}} key={key}>
            <dt>{label}</dt><dd>{result.checks[key as keyof typeof REVIEW_AREAS]}</dd>
          </div>)}</dl>
        </details>
      </>}
  </section>
}
