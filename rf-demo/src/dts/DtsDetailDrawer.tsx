import {
  ArrowLeft, ArrowRight, ArrowUpRight, Check, Copy, ExternalLink, FileText,
  Link2, Paperclip, RefreshCw, X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Tracked } from '../tracking'
import { MarkButton } from '../WorkControls'
import { fetchDtsDetail } from './api'
import { buildFileProxyUrl, extractLogLinks, htmlToPreviewHtml, isSafeHttpUrl, parseMrLinks } from './html'
import type { DtsTicketDetail } from './types'
import './dts.css'

interface Props {
  task: Tracked
  close: () => void
  copy: (text: string, message?: string) => void
  change: (id: string, data: Partial<Tracked['personal']>) => void
  onOpenTransition: (dtsNo: string) => void
  onUpdateDraftFlag?: (dtsNo: string, hasDraft: boolean) => void
}

type DrawerTab = 'detail' | 'records' | 'logs' | 'files' | 'related'

function RichHtmlBlock({ html, dtsNo }: { html: string; dtsNo: string }) {
  const safeHtml = useMemo(() => htmlToPreviewHtml(html, dtsNo), [html, dtsNo])
  if (!safeHtml) return <p className="dts-drawer-foot-hint">暂无内容。</p>
  return <div className="dts-richtext" dangerouslySetInnerHTML={{ __html: safeHtml }}/>
}

function ModifyDocView({ text }: { text: string }) {
  const segments = useMemo(() => parseMrLinks(text), [text])
  return (
    <pre className="dts-pretext">
      {segments.map((seg, idx) => {
        if (seg.type === 'mr' && seg.url) {
          return (
            <a key={idx} className="dts-mr-chip" href={seg.url} target="_blank" rel="noreferrer noopener" title={seg.url}>
              {seg.label}<ExternalLink size={11}/>
            </a>
          )
        }
        if (seg.type === 'link' && seg.url) {
          return (
            <a key={idx} href={seg.url} target="_blank" rel="noreferrer noopener" style={{ color: 'var(--accent)', textDecoration: 'underline' }}>
              {seg.label}
            </a>
          )
        }
        return <span key={idx}>{seg.text}</span>
      })}
    </pre>
  )
}

export function DtsDetailDrawer({ task, close, copy, change, onOpenTransition, onUpdateDraftFlag }: Props) {
  const [activeId, setActiveId] = useState(task.id)
  const [returnStack, setReturnStack] = useState<{ id: string; scrollTop: number; tab: DrawerTab }[]>([])
  const [tab, setTab] = useState<DrawerTab>('detail')
  const [logMode, setLogMode] = useState<'flow' | 'biz'>('flow')
  const [detail, setDetail] = useState<DtsTicketDetail | null>(null)
  const [isDemo, setIsDemo] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const pendingScroll = useRef<number | null>(null)

  const load = useCallback(async (id: string) => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchDtsDetail(id)
      setDetail(res.detail)
      setIsDemo(res.isDemo)
      if (id === task.id) {
        onUpdateDraftFlag?.(id, res.detail.hasDraft)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 DTS 详情失败。')
      setDetail(null)
    } finally {
      setLoading(false)
    }
  }, [task.id, onUpdateDraftFlag])

  useEffect(() => {
    let active = true
    queueMicrotask(() => { if (active) void load(activeId) })
    return () => { active = false }
  }, [activeId, load])

  useEffect(() => {
    if (!loading && pendingScroll.current !== null && bodyRef.current) {
      bodyRef.current.scrollTop = pendingScroll.current
      pendingScroll.current = null
    }
  }, [loading, activeId])

  const logLinks = useMemo(
    () => detail ? extractLogLinks(detail.detailDesc, detail.autoLog, detail.logfilesAndKeywords) : [],
    [detail],
  )

  const isNested = returnStack.length > 0
  const displayNo = detail?.id || activeId
  const displayTitle = detail?.title || (activeId === task.id ? task.title : activeId)
  const flowState = detail?.flowState || (activeId === task.id ? task.dtsMeta?.flowState : '') || ''
  const isClosed = flowState !== 'FS00'
  const canTransition = Boolean(detail?.canTransition && !isNested)
  const nativeUrl = detail?.remoteUrl || (activeId === task.id ? task.remoteUrl : '') || ''

  function openRelated(targetId: string) {
    setReturnStack(prev => [...prev, { id: activeId, scrollTop: bodyRef.current?.scrollTop ?? 0, tab }])
    setActiveId(targetId)
    setTab('detail')
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }

  function backToParent() {
    const prev = returnStack.at(-1)
    if (!prev) return
    setReturnStack(stack => stack.slice(0, -1))
    pendingScroll.current = prev.scrollTop
    setActiveId(prev.id)
    setTab(prev.tab)
  }

  function handleCopy() {
    copy(displayNo, `已复制单号 ${displayNo}`)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  const tabs: [DrawerTab, string, number?][] = [
    ['detail', '问题详情'],
    ['records', '开发处理', detail?.nodeRecords.length],
    ['logs', '流转记录', (detail?.flowLogs.length ?? 0) + (detail?.bizLogs.length ?? 0)],
    ['files', '附件与日志', (detail?.attachments.length ?? 0) + logLinks.length],
    ['related', '关联单据', detail?.relatedTickets.length],
  ]

  return (
    <div className="work-shade" onClick={e => { if (e.target === e.currentTarget) close() }}>
      <aside className="work dts-drawer" role="dialog" aria-modal="true" aria-label={`${displayNo} DTS 详情`}>
        {isNested && (
          <div className="dts-nested-bar">
            <button type="button" onClick={backToParent}>
              <ArrowLeft size={14}/>返回原单据 {returnStack.at(-1)?.id}
            </button>
            <span>关联单据只读查看</span>
          </div>
        )}

        <header className="dts-drawer-head">
          <div className="dts-drawer-top">
            <code className="dts-id-code">{displayNo}</code>
            <button type="button" className="dts-copy-btn" onClick={handleCopy} aria-label={`复制单号 ${displayNo}`}>
              {copied ? <Check size={12}/> : <Copy size={12}/>}
              {copied ? '已复制' : '复制'}
            </button>
            <span className="dts-badge">{isDemo ? '离线样例' : '远端 DTS'}</span>
            {detail?.hasDraft && !isClosed && <span className="dts-badge" data-tone="warn">{isDemo ? '有示例草稿' : '存在远端草稿'}</span>}
            <span className="dts-drawer-spacer"/>
            <button type="button" className="work-icon" aria-label="刷新详情" title="重新加载最新状态" onClick={() => void load(activeId)}>
              <RefreshCw size={15}/>
            </button>
            {!isNested && <>
              <MarkButton kind="pin" task={task} change={change}/>
              <MarkButton kind="watch" task={task} change={change}/>
            </>}
            <button type="button" className="work-icon" aria-label="关闭详情" onClick={close}>
              <X size={19}/>
            </button>
          </div>

          <div className="dts-drawer-summary">
            <h2>{displayTitle}</h2>
            <div className="dts-drawer-meta">
              {(detail?.severityName || task.dtsMeta?.severityName) && (
                <span className="dts-badge" data-tone="danger">{detail?.severityName || task.dtsMeta?.severityName}</span>
              )}
              <span className="dts-badge" data-tone={isClosed ? 'ok' : 'accent'}>
                {[detail?.statusCode, detail?.statusName || detail?.flowStateName].filter(Boolean).join(' · ') || '状态未知'}
              </span>
              {(detail?.product || detail?.version) && <span>{[detail?.product, detail?.version].filter(Boolean).join(' ')}</span>}
            </div>
            <div className="dts-drawer-people">
              {detail?.currentHandler && <span>当前处理人 <strong>{detail.currentHandler}</strong></span>}
              {detail?.creator && <span>提单人 <strong>{detail.creator}</strong></span>}
              {detail?.createdAt && <time>{detail.createdAt}</time>}
            </div>
          </div>

          <div className="dts-drawer-tabs" role="tablist" aria-label="DTS 详情页签">
            {tabs.map(([key, label, count]) => (
              <button key={key} type="button" role="tab" aria-pressed={tab === key} onClick={() => setTab(key)}>
                {label}
                {typeof count === 'number' && count > 0 && <small>{count}</small>}
              </button>
            ))}
          </div>
        </header>

        <div className="dts-drawer-body" ref={bodyRef}>
          {loading && <p className="dts-drawer-foot-hint">正在获取最新单据详情…</p>}
          {!loading && error && (
            <div className="dts-ws-banner" data-tone="error">
              <div style={{ flex: 1 }}>
                <strong>详情加载失败</strong>
                <div>{error}</div>
              </div>
              <button type="button" className="dts-op-btn" onClick={() => void load(activeId)}>重新加载</button>
            </div>
          )}

          {!loading && detail && tab === 'detail' && (
            <>
              <dl className="dts-kv-grid">
                <div><dt>复现条件</dt><dd>{detail.recurrenceCondition || '未单独填写'}</dd></div>
                <div><dt>重现类型</dt><dd>{detail.recurrenceType || '未填写'}</dd></div>
                <div><dt>复现次数</dt><dd>{detail.recurrenceTimes || '未填写'}</dd></div>
                <div><dt>流程名称</dt><dd>{detail.flowName || '标准流程'}</dd></div>
              </dl>

              <section className="dts-section">
                <h3>详细描述与操作步骤</h3>
                <RichHtmlBlock html={detail.detailDesc} dtsNo={detail.id}/>
              </section>

              {logLinks.length > 0 && (
                <section className="dts-section">
                  <h3>正文提取的日志链接 <small>{logLinks.length} 条</small></h3>
                  {logLinks.map(link => (
                    <div key={link.url} className="dts-file-row">
                      <div className="dts-file-row-info">
                        <strong>{link.label}</strong>
                        <small>{link.source} · {link.url}</small>
                      </div>
                      <a className="dts-op-btn" href={link.url} target="_blank" rel="noreferrer noopener">
                        打开链接<ExternalLink size={12}/>
                      </a>
                    </div>
                  ))}
                </section>
              )}
            </>
          )}

          {!loading && detail && tab === 'records' && (
            <section className="dts-section">
              {!detail.nodeRecords.length && <p className="dts-drawer-foot-hint">暂无节点处理记录。</p>}
              {detail.nodeRecords.map((rec, idx) => (
                <article key={`${rec.nodeCode}-${idx}`} className="dts-node-card">
                  <div className="dts-node-card-head">
                    <strong>{rec.nodeCode} · {rec.nodeName}</strong>
                    <span>{[rec.handler, rec.handledAt, rec.eventName].filter(Boolean).join(' · ')}</span>
                  </div>
                  {rec.reasonAnalysis && (
                    <div className="dts-subblock">
                      <div className="dts-subblock-label">原因分析</div>
                      <RichHtmlBlock html={rec.reasonAnalysis} dtsNo={detail.id}/>
                    </div>
                  )}
                  {rec.modifyDocument && (
                    <div className="dts-subblock">
                      <div className="dts-subblock-label">修改文件清单 / MR</div>
                      <ModifyDocView text={rec.modifyDocument}/>
                    </div>
                  )}
                  {rec.achieveDescribe && (
                    <div className="dts-subblock">
                      <div className="dts-subblock-label">实现说明</div>
                      <RichHtmlBlock html={rec.achieveDescribe} dtsNo={detail.id}/>
                    </div>
                  )}
                  {rec.testReport && (
                    <div className="dts-subblock">
                      <div className="dts-subblock-label">测试报告</div>
                      <RichHtmlBlock html={rec.testReport} dtsNo={detail.id}/>
                    </div>
                  )}
                  {rec.testSuggest && (
                    <div className="dts-subblock">
                      <div className="dts-subblock-label">测试建议</div>
                      <pre className="dts-pretext">{rec.testSuggest}</pre>
                    </div>
                  )}
                  {rec.reviewerSuggest && (
                    <div className="dts-subblock">
                      <div className="dts-subblock-label">审核人意见</div>
                      <RichHtmlBlock html={rec.reviewerSuggest} dtsNo={detail.id}/>
                    </div>
                  )}
                  {rec.handleSuggest && (
                    <div className="dts-subblock">
                      <div className="dts-subblock-label">处理意见</div>
                      <pre className="dts-pretext">{rec.handleSuggest}</pre>
                    </div>
                  )}
                  {rec.extraFields && rec.extraFields.length > 0 && (
                    <dl className="dts-kv-grid" style={{ marginBottom: 0, marginTop: 10 }}>
                      {rec.extraFields.map(item => (
                        <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>
                      ))}
                    </dl>
                  )}
                </article>
              ))}
            </section>
          )}

          {!loading && detail && tab === 'logs' && (
            <section className="dts-section">
              <div className="dts-seg" role="group" aria-label="日志类型">
                <button type="button" aria-pressed={logMode === 'flow'} onClick={() => setLogMode('flow')}>
                  节点流转 ({detail.flowLogs.length})
                </button>
                <button type="button" aria-pressed={logMode === 'biz'} onClick={() => setLogMode('biz')}>
                  字段变更 ({detail.bizLogs.length})
                </button>
              </div>

              {logMode === 'flow' ? (
                detail.flowLogs.length ? detail.flowLogs.map((log, i) => (
                  <div key={i} className="dts-log-item">
                    <div><strong>{log.fromNode} → {log.toNode}</strong> <span className="dts-badge">{log.eventName}</span></div>
                    {log.comment && <div>{log.comment}</div>}
                    <small>{log.actor} · {log.time}</small>
                  </div>
                )) : <p className="dts-drawer-foot-hint">暂无节点流转记录。</p>
              ) : (
                detail.bizLogs.length ? detail.bizLogs.map((log, i) => (
                  <div key={i} className="dts-log-item">
                    <div><code>{log.field}</code>：{log.oldValue} → <strong>{log.newValue}</strong></div>
                    <small>{log.actor} · {log.time}</small>
                  </div>
                )) : <p className="dts-drawer-foot-hint">暂无字段变更记录。</p>
              )}
            </section>
          )}

          {!loading && detail && tab === 'files' && (
            <>
              <section className="dts-section">
                <h3><Paperclip size={14}/>各节点附件 <small>{detail.attachments.length} 个</small></h3>
                {!detail.attachments.length && <p className="dts-drawer-foot-hint">暂无上传附件。</p>}
                {detail.attachments.map(att => (
                  <div key={att.fileUrl + att.fileName} className="dts-file-row">
                    <div className="dts-file-row-info">
                      <strong>
                        {att.fileName}
                        {att.isTestReport && <span className="dts-badge" data-tone="ok" style={{ marginLeft: 6 }}>测试报告</span>}
                      </strong>
                      <small>{[att.nodeName, att.fileSize, att.uploadedBy, att.uploadedAt].filter(Boolean).join(' · ')}</small>
                    </div>
                    {!isDemo ? (
                      <a className="dts-op-btn" href={buildFileProxyUrl(detail.id, att.fileUrl)} target="_blank" rel="noreferrer noopener">
                        下载 / 预览<ExternalLink size={12}/>
                      </a>
                    ) : (
                      <span className="dts-badge">{att.fileUrl}</span>
                    )}
                  </div>
                ))}
              </section>

              <section className="dts-section">
                <h3><Link2 size={14}/>日志链接与关键字 <small>{logLinks.length} 条链接</small></h3>
                {(detail.autoLog || detail.logfilesAndKeywords) && (
                  <dl className="dts-kv-grid">
                    {detail.autoLog && <div><dt>自动日志（autoLog）</dt><dd>{detail.autoLog}</dd></div>}
                    {detail.logfilesAndKeywords && <div><dt>日志关键字</dt><dd>{detail.logfilesAndKeywords}</dd></div>}
                  </dl>
                )}
                {logLinks.length ? logLinks.map(link => (
                  <div key={link.url} className="dts-file-row">
                    <div className="dts-file-row-info">
                      <strong>{link.label}</strong>
                      <small>{link.source} · {link.url}</small>
                    </div>
                    <a className="dts-op-btn" href={link.url} target="_blank" rel="noreferrer noopener">
                      打开<ExternalLink size={12}/>
                    </a>
                  </div>
                )) : <p className="dts-drawer-foot-hint">未提取到可用日志链接。</p>}
              </section>
            </>
          )}

          {!loading && detail && tab === 'related' && (
            <section className="dts-section">
              <h3><FileText size={14}/>关联单据</h3>
              {!detail.relatedTickets.length && <p className="dts-drawer-foot-hint">暂无关联单据。</p>}
              {detail.relatedTickets.map(rel => (
                <div key={rel.id} className="dts-file-row">
                  <div className="dts-file-row-info">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="dts-badge">{rel.relationType}</span>
                      <code>{rel.id}</code>
                      <span className="dts-badge" data-tone={rel.flowState === 'FS00' ? 'accent' : 'ok'}>{rel.statusName}</span>
                    </div>
                    <div style={{ marginTop: 4 }}>{rel.title}</div>
                  </div>
                  <button type="button" className="dts-op-btn" onClick={() => openRelated(rel.id)}>
                    只读查看<ArrowUpRight size={13}/>
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>

        <footer className="dts-drawer-foot">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {nativeUrl && isSafeHttpUrl(nativeUrl) && (
              <a className="dts-op-btn" href={nativeUrl} target="_blank" rel="noreferrer noopener">
                打开原生 DTS<ExternalLink size={13}/>
              </a>
            )}
            {detail?.transitionDisabledReason && !isNested && (
              <span className="dts-drawer-foot-hint">{detail.transitionDisabledReason}</span>
            )}
          </div>
          {!isNested && (
            <button
              type="button"
              className="dts-op-btn primary"
              disabled={!canTransition}
              title={canTransition ? '打开全屏走单工作区' : (detail?.transitionDisabledReason || '当前不可走单')}
              onClick={() => onOpenTransition(displayNo)}
            >
              {detail?.hasDraft ? '继续编辑草稿' : '进入走单'}
              <ArrowRight size={14}/>
            </button>
          )}
        </footer>
      </aside>
    </div>
  )
}
