import { ArrowRight, Check, Copy, FileText } from 'lucide-react'
import { useState } from 'react'
import type { WorkActions } from '../Items'
import type { Tracked } from '../tracking'
import { MarkButton, Priority } from '../WorkControls'
import './dts.css'

interface Props extends WorkActions {
  task: Tracked
  copy?: (text: string, message?: string) => void
  onOpenTransition?: (id: string) => void
}

function severityTone(severity: string): 'danger' | 'warn' | undefined {
  if (/Critical|致命|严重|Major/i.test(severity)) return 'danger'
  if (/Minor|一般/i.test(severity)) return 'warn'
  return undefined
}

export function DtsTicketRow({ task: t, change, open, copy, onOpenTransition }: Props) {
  const [copied, setCopied] = useState(false)
  const meta = t.dtsMeta
  const bizNo = meta?.dtsBizNo || t.id
  const flowState = meta?.flowState || (t.status === '已闭环' ? 'FS99' : 'FS00')
  const isClosed = flowState !== 'FS00'
  const statusLabel = isClosed
    ? (meta?.flowStateName || '已结束')
    : [meta?.statusCode, meta?.statusName || t.status].filter(Boolean).join(' · ')
  const severityLabel = meta?.severityName || t.personal.severity || ''
  const productVersion = [meta?.product || t.domain, meta?.version || t.personal.version].filter(Boolean).join(' ')
  const hasDraft = Boolean(meta?.hasDraft)

  function handleCopy(e: React.MouseEvent) {
    e.stopPropagation()
    if (copy) {
      copy(bizNo, `已复制单号 ${bizNo}`)
    } else if (navigator.clipboard) {
      void navigator.clipboard.writeText(bizNo)
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  return (
    <article className="dts-row" data-unread={!!t.personal.unread}>
      <Priority task={t} change={change}/>
      <div className="dts-row-main">
        <div className="dts-row-top">
          <div className="dts-id-group">
            <code className="dts-id-code">{bizNo}</code>
            <button
              type="button"
              className="dts-copy-btn"
              aria-label={`复制单号 ${bizNo}`}
              title={`复制单号 ${bizNo}`}
              onClick={handleCopy}
            >
              {copied ? <Check size={12}/> : <Copy size={12}/>}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
          <div className="dts-badges">
            {severityLabel && <span className="dts-badge" data-tone={severityTone(meta?.severityCode || severityLabel)}>{severityLabel}</span>}
            <span className="dts-badge" data-tone={isClosed ? 'ok' : 'accent'}>{statusLabel}</span>
            {hasDraft && !isClosed && <span className="dts-badge" data-tone="warn">有草稿</span>}
          </div>
        </div>

        <button type="button" className="dts-title-btn" title={t.title} onClick={() => open(t.id)}>
          <strong>{t.title}</strong>
        </button>

        <div className="dts-row-foot">
          <div className="dts-row-meta">
            {productVersion && <span>{productVersion}</span>}
            {meta?.handler && <span>处理人 <code>{meta.handler}</code></span>}
          </div>
          <div className="dts-row-ops">
            <MarkButton kind="watch" task={t} change={change}/>
            <MarkButton kind="pin" task={t} change={change}/>
            <button type="button" className="dts-op-btn" onClick={() => open(t.id)}>
              <FileText size={13}/>详情
            </button>
            <button
              type="button"
              className={`dts-op-btn${!isClosed ? ' primary' : ''}`}
              disabled={isClosed}
              title={isClosed ? '当前状态不可走单' : hasDraft ? '从草稿继续编辑' : '进入走单工作区'}
              onClick={() => onOpenTransition?.(t.id)}
            >
              {isClosed ? '走单 · 禁用' : hasDraft ? '继续编辑' : '进入走单'}
              {!isClosed && <ArrowRight size={13}/>}
            </button>
          </div>
        </div>
      </div>
    </article>
  )
}
