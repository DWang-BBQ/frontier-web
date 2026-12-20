import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Copy, ExternalLink,
  FilePlus2, FileText, Paperclip, RefreshCw, Save, Trash2, X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { executeDtsTicket, fetchDtsDetail, fetchDtsTransitionConfig, saveDtsDraft } from './api'
import { DtsRichTextEditor } from './DtsRichTextEditor'
import { dtsReferences } from '../dt/evidence'
import type { DtRunSummary } from '../dt/api'
import type { Snapshot as ReviewSnapshot } from '../review/model'
import {
  evaluateFields, formatFieldDisplayValue, mergeDraftValues, serializeDtsPayload, validateTransition,
  type EvaluatedField, type ValidationIssue,
} from './engine'
import { DEMO_HANDLER_DIRECTORY, OFFLINE_DTS_TICKETS } from './fixtures'
import { extractLogLinks, htmlToPreviewHtml, parseMrLinks, textParagraph } from './html'
import {
  checkTestEvidence, DTS_TEMPLATES, hasSubstantiveContent, HUMAN_REVIEW_LABELS,
  humanReviewStatus, isHumanReviewField, type HumanReviewFieldId,
} from './templates'
import type {
  DtsAttachmentItem, DtsCascadeItem, DtsFieldOption, DtsFieldSection,
  DtsTicketDetail, DtsTransitionConfig,
} from './types'
import './dts.css'

interface Props {
  dtsNo: string
  reviews?: ReviewSnapshot
  dtRuns?: DtRunSummary[]
  copy: (text: string, message?: string) => void
  notify: (message: string) => void
  onBack: () => void
  onAfterSaveDraft?: (dtsNo: string) => void
  onAfterExecute?: (dtsNo: string) => void
}

const SECTION_META: { id: DtsFieldSection; code: string; title: string }[] = [
  { id: 'locate', code: '01', title: '问题定位 · 原因分析、缺陷分类' },
  { id: 'modify', code: '02', title: '修改说明 · 实现说明、MR 链接' },
  { id: 'test', code: '03', title: '测试验证 · 测试建议、报告、附件' },
  { id: 'opinion', code: '04', title: '处理意见' },
  { id: 'other', code: '05', title: '其他属性' },
]

function SafeHtml({ html, dtsNo }: { html: string; dtsNo: string }) {
  const safe = useMemo(() => htmlToPreviewHtml(html, dtsNo), [html, dtsNo])
  if (!safe) return <p className="dts-field-help">暂无内容。</p>
  return <div className="dts-richtext" dangerouslySetInnerHTML={{ __html: safe }}/>
}

function CascadeControl({
  field,
  value,
  disabled,
  onChange,
}: {
  field: EvaluatedField
  value: unknown
  disabled: boolean
  onChange: (next: DtsCascadeItem[]) => void
}) {
  const keys = field.cascadeKeys ?? ['level1']
  const labels = field.cascadeLabels ?? keys
  const current: DtsCascadeItem[] = Array.isArray(value) ? (value as DtsCascadeItem[]) : []

  function optionsAtLevel(level: number): DtsFieldOption[] {
    let list = field.options
    for (let i = 0; i < level; i++) {
      const chosenVal = current[i]?.value
      const found = list.find(opt => opt.key === chosenVal)
      list = found?.children ?? []
    }
    return list
  }

  function handleSelect(level: number, nextKey: string) {
    const opts = optionsAtLevel(level)
    const selectedOpt = opts.find(o => o.key === nextKey)
    const nextItems: DtsCascadeItem[] = []
    for (let i = 0; i < keys.length; i++) {
      if (i < level) {
        nextItems.push(current[i] ?? { key: keys[i], value: null })
      } else if (i === level) {
        nextItems.push({ key: keys[i], value: nextKey || null, label: selectedOpt?.label })
      } else {
        nextItems.push({ key: keys[i], value: null })
      }
    }
    onChange(nextItems)
  }

  return (
    <div className="dts-cascade-grid">
      {keys.map((keyName, idx) => {
        const opts = optionsAtLevel(idx)
        const selectedVal = current[idx]?.value ?? ''
        const parentMissing = idx > 0 && !current[idx - 1]?.value
        return (
          <label key={keyName} className="dts-cascade-level">
            <small>{labels[idx] || keyName} ({keyName})</small>
            <select
              className="dts-select"
              disabled={disabled || parentMissing || !opts.length}
              value={selectedVal || ''}
              onChange={e => handleSelect(idx, e.target.value)}
            >
              <option value="">{parentMissing ? '请先选择上一级' : '请选择…'}</option>
              {opts.map(opt => (
                <option key={opt.key} value={opt.key}>{opt.label} ({opt.key})</option>
              ))}
            </select>
          </label>
        )
      })}
    </div>
  )
}

export function DtsTransitionWorkspace({ dtsNo, reviews, dtRuns, copy, notify, onBack, onAfterSaveDraft, onAfterExecute }: Props) {
  const [config, setConfig] = useState<DtsTransitionConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [values, setValues] = useState<Record<string, unknown>>({})
  const references = useMemo(() => {
    if (config?.isDemo || config?.id !== dtsNo || !reviews || !dtRuns) return []
    return dtsReferences(dtsNo, reviews, dtRuns)
  }, [config?.isDemo, config?.id, dtsNo, reviews, dtRuns])
  const [confirmedFields, setConfirmedFields] = useState<Record<string, boolean>>({})
  const [dirty, setDirty] = useState(false)
  const [draftMeta, setDraftMeta] = useState<{ applied: boolean; source: string; updatedAt: string; conflicts: string[]; mismatchReason: string }>({
    applied: false, source: '', updatedAt: '', conflicts: [], mismatchReason: '',
  })

  // Reference pane state
  const [refTab, setRefTab] = useState<'current' | 'history'>('current')
  const [refIdInput, setRefIdInput] = useState('')
  const [refDetail, setRefDetail] = useState<DtsTicketDetail | null>(null)
  const [refLoading, setRefLoading] = useState(false)
  const [refError, setRefError] = useState('')
  const [rawModal, setRawModal] = useState<{ title: string; html?: string; text?: string; dtsNo: string } | null>(null)

  // Layout & mobile tab state
  const [mobilePane, setMobilePane] = useState<'ref' | 'edit'>('edit')
  const [leftPct, setLeftPct] = useState(35)
  const splitRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)

  // Modals & submission state
  const [issues, setIssues] = useState<ValidationIssue[]>([])
  const [templatePreview, setTemplatePreview] = useState<{ fieldId: HumanReviewFieldId } | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [showRawPayload, setShowRawPayload] = useState(false)
  const [leaveGuardOpen, setLeaveGuardOpen] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [executing, setExecuting] = useState(false)
  const [actionFeedback, setActionFeedback] = useState<{ tone: 'ok' | 'error' | 'warn'; text: string } | null>(null)
  const [handlerQuery, setHandlerQuery] = useState('')
  const [copied, setCopied] = useState(false)

  const loadConfig = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const cfg = await fetchDtsTransitionConfig(dtsNo)
      setConfig(cfg)
      const merged = mergeDraftValues(cfg.initialValues, cfg.draft, cfg.currentNodeCode, cfg.currentHandler)
      if (!merged.values.eventNo && cfg.events[0]?.eventNo) {
        merged.values.eventNo = cfg.events[0].eventNo
      }
      setValues(merged.values)
      setConfirmedFields({})
      setDirty(false)
      setIssues([])
      setDraftMeta({
        applied: merged.applied,
        source: cfg.draft?.source || '',
        updatedAt: cfg.draft?.updatedAt || '',
        conflicts: merged.conflicts,
        mismatchReason: merged.mismatchReason,
      })
      const firstRelated = cfg.detail?.relatedTickets[0]?.id || OFFLINE_DTS_TICKETS.find(t => t.id !== dtsNo)?.id || ''
      if (firstRelated) setRefIdInput(firstRelated)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '加载 DTS 走单配置失败。')
    } finally {
      setLoading(false)
    }
  }, [dtsNo])

  useEffect(() => {
    let active = true
    queueMicrotask(() => { if (active) void loadConfig() })
    return () => { active = false }
  }, [loadConfig])

  // Browser beforeunload guard when form has unsaved modifications
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  // Resizable splitter drag handler
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current || !splitRef.current) return
      const rect = splitRef.current.getBoundingClientRect()
      const pct = ((e.clientX - rect.left) / rect.width) * 100
      setLeftPct(Math.max(24, Math.min(52, pct)))
    }
    const onUp = () => { draggingRef.current = false }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  const loadReferenceTicket = useCallback(async (targetId: string) => {
    const clean = targetId.trim()
    if (!clean) return
    setRefLoading(true)
    setRefError('')
    try {
      const res = await fetchDtsDetail(clean)
      setRefDetail(res.detail)
    } catch (err) {
      setRefError(err instanceof Error ? err.message : '加载参考单据失败。')
      setRefDetail(null)
    } finally {
      setRefLoading(false)
    }
  }, [])

  useEffect(() => {
    if (refTab !== 'history' || !refIdInput || refDetail?.id === refIdInput) return
    let active = true
    queueMicrotask(() => { if (active) void loadReferenceTicket(refIdInput) })
    return () => { active = false }
  }, [refTab, refIdInput, refDetail, loadReferenceTicket])

  const evaluatedFields = useMemo(
    () => config ? evaluateFields(config.fields, values) : [],
    [config, values],
  )

  const selectedEvent = useMemo(
    () => config?.events.find(ev => ev.eventNo === values.eventNo) ?? config?.events[0],
    [config, values.eventNo],
  )

  const serializedPreview = useMemo(
    () => config ? serializeDtsPayload(evaluatedFields, values, config.initialValues, selectedEvent) : null,
    [config, evaluatedFields, values, selectedEvent],
  )

  const issueByField = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of issues) {
      if (!map.has(item.fieldId)) map.set(item.fieldId, item.message)
    }
    return map
  }, [issues])

  const testEvidence = useMemo(() => {
    const atts = Array.isArray(values.sAttachment) ? (values.sAttachment as DtsAttachmentItem[]) : []
    return checkTestEvidence(values.sTestReport, atts)
  }, [values.sTestReport, values.sAttachment])

  const activeReference = refTab === 'current' ? (config?.detail ?? null) : refDetail
  const activeRefLogLinks = useMemo(
    () => activeReference ? extractLogLinks(activeReference.detailDesc, activeReference.autoLog, activeReference.logfilesAndKeywords) : [],
    [activeReference],
  )

  function updateField(fieldId: string, nextVal: unknown) {
    setValues(prev => ({ ...prev, [fieldId]: nextVal }))
    setDirty(true)
    setActionFeedback(null)
    if (isHumanReviewField(fieldId)) {
      setConfirmedFields(prev => ({ ...prev, [fieldId]: false }))
    }
    setIssues(prev => prev.filter(i => i.fieldId !== fieldId))
  }

  function applyTemplate(fieldId: HumanReviewFieldId, mode: 'replace' | 'append') {
    const spec = DTS_TEMPLATES[fieldId]
    const snippet = spec.isHtml ? spec.html : spec.plainText
    const prev = typeof values[fieldId] === 'string' ? (values[fieldId] as string) : ''
    const next = mode === 'append' && prev.trim()
      ? (spec.isHtml ? prev + snippet : prev.trimEnd() + '\n\n' + snippet)
      : snippet
    updateField(fieldId, next)
    setTemplatePreview(null)
    notify(`已插入「${spec.title}」填写模板（占位符不计为已完成）`)
  }

  function requestInsertTemplate(fieldId: HumanReviewFieldId) {
    const current = values[fieldId]
    if (typeof current === 'string' && current.trim().length > 0) {
      setTemplatePreview({ fieldId })
    } else {
      applyTemplate(fieldId, 'replace')
    }
  }

  function addHandlerCandidate(entry: string) {
    const cur = typeof values.sHandlers === 'string' ? values.sHandlers.trim() : ''
    const parts = cur ? cur.split(';').map(s => s.trim()).filter(Boolean) : []
    if (!parts.includes(entry)) parts.push(entry)
    updateField('sHandlers', parts.join('; '))
    setHandlerQuery('')
  }

  async function handleSaveDraft(): Promise<boolean> {
    if (!config || !serializedPreview || savingDraft) return false
    setSavingDraft(true)
    setActionFeedback(null)
    try {
      const res = await saveDtsDraft(
        config.id,
        {
          eventNo: serializedPreview.eventNo,
          targetNodeNo: serializedPreview.targetNodeNo,
          dtsInfo: serializedPreview.dtsInfo,
        },
        { isDemo: config.isDemo, handler: config.currentHandler },
      )
      setDirty(false)
      setDraftMeta(prev => ({
        ...prev,
        applied: true,
        source: res.isDemo ? '本地演示草稿（离线模式）' : '远端 DTS 草稿',
        updatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
        conflicts: [],
      }))
      setActionFeedback({
        tone: 'ok',
        text: res.isDemo
          ? '已保存到本地演示草稿（重新进入工作区可验证字段与附件恢复，节点保持不变）。'
          : '已保存到远端 DTS 草稿，节点保持不变。',
      })
      onAfterSaveDraft?.(config.id)
      return true
    } catch (err) {
      setActionFeedback({ tone: 'error', text: err instanceof Error ? err.message : '保存草稿失败，已保留当前输入。' })
      return false
    } finally {
      setSavingDraft(false)
    }
  }

  function handleNextStep() {
    if (!config) return
    const found = validateTransition(evaluatedFields, values, selectedEvent, {
      currentNodeCode: config.currentNodeCode,
    })
    setIssues(found)
    if (found.length > 0) {
      setActionFeedback({ tone: 'error', text: `共有 ${found.length} 项校验未通过，请先定位修复标红字段。` })
      const firstId = found[0].fieldId
      const target = document.getElementById(`dts-field-${firstId}`)
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    setActionFeedback(null)
    setConfirmOpen(true)
  }

  async function handleConfirmExecute() {
    if (!config || !serializedPreview || executing) return
    setExecuting(true)
    try {
      const res = await executeDtsTicket(
        config.id,
        {
          eventNo: serializedPreview.eventNo,
          expectedNodeNo: config.currentNodeCode,
          targetNodeNo: serializedPreview.targetNodeNo,
          dtsInfo: serializedPreview.dtsInfo,
        },
        { isDemo: config.isDemo },
      )
      setConfirmOpen(false)
      setDirty(false)
      notify(res.isDemo
        ? `离线演示：已通过走单前全部校验（目标节点 ${serializedPreview.targetNodeNo}，未写入生产 DTS）。`
        : `单据 ${config.id} 已成功走单至 ${serializedPreview.targetNodeNo}。`)
      onAfterExecute?.(config.id)
      onBack()
    } catch (err) {
      setConfirmOpen(false)
      setActionFeedback({ tone: 'error', text: err instanceof Error ? err.message : '走单提交失败，请先刷新核对当前节点状态，避免重复提交。' })
    } finally {
      setExecuting(false)
    }
  }

  function handleBackClick() {
    if (dirty) setLeaveGuardOpen(true)
    else onBack()
  }

  function handleCopyId() {
    copy(dtsNo, `已复制单号 ${dtsNo}`)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  function addDemoAttachment(isTestReport: boolean) {
    const existing = Array.isArray(values.sAttachment) ? (values.sAttachment as DtsAttachmentItem[]) : []
    const stamp = new Date().toISOString().slice(0, 7).replace('-', '')
    const idx = existing.length + 1
    const item: DtsAttachmentItem = {
      fileUrl: `/${stamp}/${isTestReport ? `test-report-${idx}.pdf` : `trace-log-${idx}.txt`}`,
      fileName: isTestReport ? `开发自验测试报告_${idx}.pdf` : `回归日志归档_${idx}.txt`,
      fileSize: isTestReport ? '1.2MB' : '340KB',
      nodeName: config?.currentNodeName || 'DTS009',
      uploadedBy: config?.currentHandler || '',
      uploadedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      isTestReport,
      status: 'uploaded',
    }
    updateField('sAttachment', [...existing, item])
  }

  function renderFieldControl(field: EvaluatedField) {
    const val = values[field.fieldId]
    const disabled = !config?.canEdit || Boolean(field.readonly)

    if (field.control === 'handler') {
      const q = handlerQuery.trim().toLowerCase()
      const candidates = DEMO_HANDLER_DIRECTORY.filter(
        c => !q || c.name.toLowerCase().includes(q) || c.employeeId.includes(q) || c.team.toLowerCase().includes(q),
      )
      return (
        <div className="dts-handler-box">
          <input
            type="text"
            className="dts-input"
            disabled={disabled}
            value={typeof val === 'string' ? val : ''}
            placeholder={field.placeholder || '姓名 工号（多人用英文分号分隔）'}
            onChange={e => updateField(field.fieldId, e.target.value)}
          />
          {!disabled && (
            <>
              <input
                type="search"
                className="dts-input"
                style={{ fontSize: 12.5, padding: '6px 10px', background: '#faf9f5' }}
                placeholder="快速检索姓名或工号点击追加…"
                value={handlerQuery}
                onChange={e => setHandlerQuery(e.target.value)}
              />
              <div className="dts-handler-suggestions">
                {candidates.map(c => {
                  const full = `${c.name} ${c.employeeId}`
                  return (
                    <button key={c.employeeId} type="button" className="dts-handler-chip" onClick={() => addHandlerCandidate(full)}>
                      {full} · {c.team}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )
    }

    if (field.control === 'boolean') {
      const [yesLabel, noLabel] = field.booleanLabels ?? ['是', '否']
      return (
        <div className="dts-radio-group" role="radiogroup" aria-label={field.label}>
          <label className="dts-radio-pill" data-active={val === true}>
            <input type="radio" name={field.fieldId} disabled={disabled} checked={val === true} onChange={() => updateField(field.fieldId, true)}/>
            {yesLabel}
          </label>
          <label className="dts-radio-pill" data-active={val === false}>
            <input type="radio" name={field.fieldId} disabled={disabled} checked={val === false} onChange={() => updateField(field.fieldId, false)}/>
            {noLabel}
          </label>
        </div>
      )
    }

    if (field.control === 'tristate') {
      return (
        <div className="dts-radio-group" role="radiogroup" aria-label={field.label}>
          <label className="dts-radio-pill" data-active={val === true}>
            <input type="radio" name={field.fieldId} disabled={disabled} checked={val === true} onChange={() => updateField(field.fieldId, true)}/>
            是 (true)
          </label>
          <label className="dts-radio-pill" data-active={val === false}>
            <input type="radio" name={field.fieldId} disabled={disabled} checked={val === false} onChange={() => updateField(field.fieldId, false)}/>
            否 (false)
          </label>
          <label className="dts-radio-pill" data-active={val === null}>
            <input type="radio" name={field.fieldId} disabled={disabled} checked={val === null} onChange={() => updateField(field.fieldId, null)}/>
            暂未指定 (null)
          </label>
        </div>
      )
    }

    if (field.control === 'cascade') {
      return (
        <CascadeControl
          field={field}
          value={val}
          disabled={disabled}
          onChange={next => updateField(field.fieldId, next)}
        />
      )
    }

    if (field.control === 'select') {
      return (
        <select
          className="dts-select"
          disabled={disabled}
          value={typeof val === 'string' ? val : ''}
          onChange={e => updateField(field.fieldId, e.target.value)}
        >
          <option value="">请选择…</option>
          {field.options.map(opt => (
            <option key={opt.key} value={opt.key}>{opt.label} ({opt.key})</option>
          ))}
        </select>
      )
    }

    if (field.control === 'richtext') {
      return (
        <DtsRichTextEditor
          dtsNo={config?.id || dtsNo}
          value={typeof val === 'string' ? val : ''}
          placeholder={field.placeholder}
          disabled={disabled}
          isDemo={config?.isDemo}
          onChange={next => updateField(field.fieldId, next)}
          onNotice={notify}
        />
      )
    }

    if (field.control === 'multiline') {
      const str = typeof val === 'string' ? val : ''
      const mrLinks = field.fieldId === 'sModifyDocument' ? parseMrLinks(str).filter(s => s.type === 'mr') : []
      return (
        <>
          <textarea
            className="dts-textarea"
            rows={4}
            disabled={disabled}
            placeholder={field.placeholder}
            value={str}
            onChange={e => updateField(field.fieldId, e.target.value)}
          />
          {mrLinks.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <small className="dts-field-help">已识别 MR：</small>
              {mrLinks.map((m, i) => (
                <a key={i} className="dts-mr-chip" href={m.url} target="_blank" rel="noreferrer noopener">
                  {m.label}<ExternalLink size={11}/>
                </a>
              ))}
            </div>
          )}
        </>
      )
    }

    if (field.control === 'attachment') {
      const atts = Array.isArray(val) ? (val as DtsAttachmentItem[]) : []
      return (
        <div style={{ display: 'grid', gap: 8 }}>
          {atts.map((att, idx) => (
            <div key={att.fileUrl + idx} className="dts-file-row" style={{ marginBottom: 0 }}>
              <div className="dts-file-row-info">
                <strong>{att.fileName}</strong>
                <small>{att.fileUrl}{att.fileSize ? ` · ${att.fileSize}` : ''}</small>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--soft)' }}>
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={Boolean(att.isTestReport)}
                  onChange={e => {
                    const next = atts.map((item, i) => i === idx ? { ...item, isTestReport: e.target.checked } : item)
                    updateField(field.fieldId, next)
                  }}
                />
                标记为测试报告
              </label>
              {!disabled && (
                <button
                  type="button"
                  className="dts-copy-btn"
                  aria-label={`移除 ${att.fileName}`}
                  onClick={() => updateField(field.fieldId, atts.filter((_, i) => i !== idx))}
                >
                  <Trash2 size={13}/>移除
                </button>
              )}
            </div>
          ))}
          {!atts.length && <p className="dts-field-help">暂未关联附件。</p>}
          {!disabled && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {config?.isDemo ? (
                <>
                  <button type="button" className="dts-op-btn" onClick={() => addDemoAttachment(true)}>
                    <Paperclip size={13}/>模拟关联测试报告文档
                  </button>
                  <button type="button" className="dts-op-btn" onClick={() => addDemoAttachment(false)}>
                    <Paperclip size={13}/>模拟附加普通日志
                  </button>
                </>
              ) : (
                <span className="dts-field-help">附件上传接口将在 P3 接入 getUploadAuthCode + x-dts-mcp-upload-token。</span>
              )}
            </div>
          )}
        </div>
      )
    }

    if (field.control === 'unknown') {
      return (
        <div className="dts-ws-banner" data-tone="warn" style={{ marginBottom: 0 }}>
          <AlertTriangle size={15}/>
          <span>未适配字段类型 <code>{field.fieldId}</code>，系统已阻止误提交。</span>
        </div>
      )
    }

    return (
      <input
        type={field.control === 'date' ? 'date' : 'text'}
        className="dts-input"
        disabled={disabled}
        placeholder={field.placeholder}
        value={typeof val === 'string' ? val : ''}
        onChange={e => updateField(field.fieldId, e.target.value)}
      />
    )
  }

  function renderFieldBlock(field: EvaluatedField) {
    const isHuman = isHumanReviewField(field.fieldId)
    const humanState = isHuman ? humanReviewStatus(field.fieldId, values[field.fieldId], Boolean(confirmedFields[field.fieldId])) : null
    const err = issueByField.get(field.fieldId)
    const canConfirm = isHuman && hasSubstantiveContent(field.fieldId, values[field.fieldId])
    const showEvidenceBar = field.fieldId === 'sTestReport' && config?.currentNodeCode === 'DTS009' && selectedEvent?.eventNo === 'DTSE0910' && values.bIsNoModify === false

    return (
      <div key={field.fieldId} id={`dts-field-${field.fieldId}`} className="dts-field">
        <div className="dts-field-head">
          <div className="dts-field-label">
            <span>{field.label}</span>
            {field.required && <span className="req" title="远端必填">*</span>}
            <code>{field.fieldId}</code>
          </div>
          <div className="dts-field-tools">
            {isHuman && humanState && (
              <span
                className="dts-badge"
                data-tone={humanState === 'confirmed' ? 'ok' : humanState === 'pending_review' ? 'warn' : undefined}
              >
                {HUMAN_REVIEW_LABELS[humanState]}
              </span>
            )}
            {isHuman && config?.canEdit && (
              <>
                <button
                  type="button"
                  className="dts-copy-btn"
                  onClick={() => requestInsertTemplate(field.fieldId as HumanReviewFieldId)}
                >
                  <FilePlus2 size={12}/>插入模板
                </button>
                <button
                  type="button"
                  className="dts-copy-btn"
                  disabled={!canConfirm}
                  title={canConfirm ? '标记已人工核对' : '请先填写实质内容（不能仅保留模板占位符）'}
                  onClick={() => setConfirmedFields(prev => ({ ...prev, [field.fieldId]: !prev[field.fieldId] }))}
                >
                  <CheckCircle2 size={12}/>{confirmedFields[field.fieldId] ? '取消核对' : '标记已核对'}
                </button>
              </>
            )}
          </div>
        </div>

        {field.fieldId === 'sTestReport' && field.control === 'richtext' && config?.canEdit && !field.readonly
          && references.map(ref => {
            const current = typeof values.sTestReport === 'string' ? values.sTestReport : ''
            const paragraph = textParagraph(ref.text)
            const inserted = current.includes(paragraph)
            return <details key={ref.id} className="dts-field-help dts-evidence">
              <summary>引用同版本自验结果 · {ref.label}</summary>
              <p>{ref.text}</p>
              <p>来自本机报告快照，请核对 MR 最新版本。摘要不能替代截图或测试文档。</p>
              <button className="dts-copy-btn" type="button" disabled={inserted || savingDraft || executing}
                onClick={() => updateField('sTestReport', current + paragraph)}>
                {inserted ? '已追加' : '追加到报告末尾'}
              </button>
            </details>
          })}

        {renderFieldControl(field)}

        {showEvidenceBar && (
          <div className="dts-field-help" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="dts-badge" data-tone={testEvidence.ok ? 'ok' : 'warn'}>
              测试举证：{testEvidence.imageCount} 张截图 · {testEvidence.docCount} 份测试文档
            </span>
            {!testEvidence.ok && <span style={{ color: '#9a5b08' }}>{testEvidence.reason}</span>}
          </div>
        )}
        {field.help && <p className="dts-field-help">{field.help}</p>}
        {err && <p className="dts-field-err">{err}</p>}
      </div>
    )
  }

  const flowFields = evaluatedFields.filter(f => f.section === 'flow' && !f.hidden)

  return (
    <div className="dts-ws">
      <header className="dts-ws-bar">
        <div className="dts-ws-bar-left">
          <button type="button" className="dts-ws-back" onClick={handleBackClick}>
            <ArrowLeft size={15}/>返回列表
          </button>
          <code className="dts-id-code">{dtsNo}</code>
          <button type="button" className="dts-copy-btn" onClick={handleCopyId} aria-label={`复制单号 ${dtsNo}`}>
            {copied ? <Check size={12}/> : <Copy size={12}/>}
            {copied ? '已复制' : '复制'}
          </button>
          {config?.isDemo && <span className="dts-badge">离线演示模式</span>}
          {dirty ? <span className="dts-badge" data-tone="warn">有未保存的修改</span>
            : draftMeta.applied ? <span className="dts-badge" data-tone="ok">已同步草稿</span> : null}
        </div>
        <div className="dts-ws-bar-right">
          <button type="button" className="dts-op-btn" onClick={() => void loadConfig()} disabled={loading}>
            <RefreshCw size={13}/>刷新配置
          </button>
          <button
            type="button"
            className="dts-op-btn"
            disabled={!config?.canEdit || savingDraft}
            onClick={() => void handleSaveDraft()}
          >
            <Save size={13}/>{savingDraft ? '保存中…' : '保存到 DTS 草稿'}
          </button>
          <button
            type="button"
            className="dts-op-btn primary"
            disabled={!config?.canEdit || executing}
            onClick={handleNextStep}
          >
            下一步<ArrowRight size={14}/>
          </button>
        </div>
      </header>

      <div className="dts-ws-mobile-tabs">
        <div className="dts-seg" style={{ marginBottom: 0 }} role="group" aria-label="视图切换">
          <button type="button" aria-pressed={mobilePane === 'ref'} onClick={() => setMobilePane('ref')}>问题参考</button>
          <button type="button" aria-pressed={mobilePane === 'edit'} onClick={() => setMobilePane('edit')}>走单编辑</button>
        </div>
      </div>

      {loading && <div style={{ padding: 28, color: 'var(--muted)' }}>正在获取最新节点配置与草稿信息…</div>}

      {!loading && loadError && (
        <div style={{ padding: 24 }}>
          <div className="dts-ws-banner" data-tone="error">
            <div style={{ flex: 1 }}>
              <strong>无法加载走单工作区</strong>
              <div>{loadError}</div>
            </div>
            <button type="button" className="dts-op-btn" onClick={() => void loadConfig()}>重新加载</button>
          </div>
        </div>
      )}

      {!loading && config && (
        <div className="dts-ws-split" ref={splitRef}>
          {/* Left Read-Only Reference Pane */}
          <aside
            className="dts-ws-ref"
            style={{ width: `${leftPct}%` }}
            data-mobile-hidden={mobilePane !== 'ref'}
          >
            <div className="dts-seg" role="group" aria-label="参考来源">
              <button type="button" aria-pressed={refTab === 'current'} onClick={() => setRefTab('current')}>当前问题</button>
              <button type="button" aria-pressed={refTab === 'history'} onClick={() => setRefTab('history')}>历史参考（只读）</button>
            </div>

            {refTab === 'history' && (
              <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                <input
                  type="text"
                  className="dts-input"
                  style={{ fontSize: 12.5, padding: '6px 9px' }}
                  placeholder="输入历史单号如 DTS2026011400970"
                  value={refIdInput}
                  onChange={e => setRefIdInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') void loadReferenceTicket(refIdInput) }}
                />
                <button type="button" className="dts-op-btn" onClick={() => void loadReferenceTicket(refIdInput)}>查看</button>
              </div>
            )}

            {refTab === 'history' && refLoading && <p className="dts-field-help">正在加载参考单据…</p>}
            {refTab === 'history' && refError && <p className="dts-field-err">{refError}</p>}

            {activeReference && (
              <>
                <div style={{ marginBottom: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                    <code className="dts-id-code">{activeReference.id}</code>
                    <span className="dts-badge">{activeReference.statusCode || activeReference.flowStateName}</span>
                    {refTab === 'history' && <span className="dts-badge">仅对照 · 不复制结论</span>}
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 560, lineHeight: 1.5 }}>{activeReference.title}</div>
                </div>

                <details className="dts-ref-acc" open>
                  <summary><span>问题现象与操作步骤</span><FileText size={13}/></summary>
                  <div className="dts-ref-acc-body">
                    <div className="dts-field-help" style={{ marginBottom: 8 }}>
                      复现条件：{activeReference.recurrenceCondition || '未单独填写'}
                    </div>
                    <SafeHtml html={activeReference.detailDesc} dtsNo={activeReference.id}/>
                  </div>
                </details>

                <details className="dts-ref-acc">
                  <summary><span>日志与附件 ({activeReference.attachments.length + activeRefLogLinks.length})</span><Paperclip size={13}/></summary>
                  <div className="dts-ref-acc-body">
                    {activeReference.attachments.map((att, i) => (
                      <div key={i} className="dts-field-help" style={{ marginBottom: 6 }}>
                        • {att.fileName} {att.fileSize ? `(${att.fileSize})` : ''}
                      </div>
                    ))}
                    {activeRefLogLinks.map(link => (
                      <div key={link.url} style={{ marginBottom: 6, fontSize: 12.5 }}>
                        <a href={link.url} target="_blank" rel="noreferrer noopener" style={{ color: 'var(--accent)', textDecoration: 'underline', wordBreak: 'break-all' }}>
                          {link.label}
                        </a>
                      </div>
                    ))}
                    {!activeReference.attachments.length && !activeRefLogLinks.length && <p className="dts-field-help">暂无附件或日志链接。</p>}
                  </div>
                </details>

                {activeReference.nodeRecords.filter(r => r.achieveDescribe || r.testReport || r.modifyDocument).map((rec, idx) => (
                  <div key={idx}>
                    {rec.achieveDescribe && (
                      <details className="dts-ref-acc">
                        <summary>
                          <span>{rec.nodeCode} 实现说明</span>
                          <button
                            type="button"
                            className="dts-copy-btn"
                            onClick={e => {
                              e.preventDefault()
                              setRawModal({ title: `${activeReference.id} · ${rec.nodeCode} 实现说明（只读）`, html: rec.achieveDescribe, dtsNo: activeReference.id })
                            }}
                          >查看原文</button>
                        </summary>
                        <div className="dts-ref-acc-body"><SafeHtml html={rec.achieveDescribe} dtsNo={activeReference.id}/></div>
                      </details>
                    )}
                    {rec.testReport && (
                      <details className="dts-ref-acc">
                        <summary>
                          <span>{rec.nodeCode} 测试报告</span>
                          <button
                            type="button"
                            className="dts-copy-btn"
                            onClick={e => {
                              e.preventDefault()
                              setRawModal({ title: `${activeReference.id} · ${rec.nodeCode} 测试报告（只读）`, html: rec.testReport, dtsNo: activeReference.id })
                            }}
                          >查看原文</button>
                        </summary>
                        <div className="dts-ref-acc-body"><SafeHtml html={rec.testReport} dtsNo={activeReference.id}/></div>
                      </details>
                    )}
                    {rec.modifyDocument && (
                      <details className="dts-ref-acc">
                        <summary><span>{rec.nodeCode} 修改清单</span></summary>
                        <div className="dts-ref-acc-body"><pre className="dts-pretext">{rec.modifyDocument}</pre></div>
                      </details>
                    )}
                  </div>
                ))}
              </>
            )}
          </aside>

          <div
            className="dts-ws-divider"
            role="separator"
            aria-orientation="vertical"
            title="拖动调整参考栏宽度"
            onMouseDown={() => { draggingRef.current = true }}
          />

          {/* Right Form Editor Pane */}
          <section className="dts-ws-editor" aria-label="走单编辑" data-mobile-hidden={mobilePane !== 'edit'}>
            <div className="dts-ws-flow-head">
              <div className="dts-ws-flow-route">
                <span>{config.currentNodeCode} {config.currentNodeName}</span>
                {selectedEvent && (
                  <>
                    <ArrowRight size={15} style={{ color: 'var(--accent)' }}/>
                    <span>{selectedEvent.targetNodeNo} {selectedEvent.targetNodeName}</span>
                  </>
                )}
              </div>
              <span className="dts-field-help">{[config.product, config.version].filter(Boolean).join(' ')}</span>
            </div>

            {!config.canEdit && (
              <div className="dts-ws-banner" data-tone="warn">
                <AlertTriangle size={16}/>
                <div><strong>当前单据为只读状态：</strong>{config.readOnlyReason || '无编辑或走单权限。'}</div>
              </div>
            )}

            {draftMeta.applied && (
              <div className="dts-ws-banner" data-tone={draftMeta.conflicts.length || draftMeta.mismatchReason ? 'warn' : 'info'}>
                <CheckCircle2 size={16}/>
                <div>
                  <strong>已恢复草稿：</strong>{draftMeta.source}（{draftMeta.updatedAt}），请逐项核对内容。
                  {draftMeta.mismatchReason && <div>{draftMeta.mismatchReason}</div>}
                  {draftMeta.conflicts.length > 0 && (
                    <div>以下字段远端初始值与草稿不一致，已优先展示草稿值，请核对：<code>{draftMeta.conflicts.join(', ')}</code></div>
                  )}
                </div>
              </div>
            )}

            {actionFeedback && (
              <div className="dts-ws-banner" data-tone={actionFeedback.tone}>
                <span>{actionFeedback.text}</span>
              </div>
            )}

            {/* Flow control block */}
            <section className="dts-form-group">
              <div className="dts-form-group-head">
                <span><code>00</code>流转动作与处理人</span>
                {selectedEvent && <span className="dts-badge" data-tone="accent">{selectedEvent.eventNo}</span>}
              </div>
              <div className="dts-form-group-body">
                <div className="dts-field" id="dts-field-eventNo">
                  <div className="dts-field-head">
                    <div className="dts-field-label">
                      <span>处理方式</span><span className="req">*</span><code>eventNo</code>
                    </div>
                  </div>
                  <select
                    className="dts-select"
                    disabled={!config.canEdit || !config.events.length}
                    value={typeof values.eventNo === 'string' ? values.eventNo : ''}
                    onChange={e => updateField('eventNo', e.target.value)}
                  >
                    {config.events.map(ev => (
                      <option key={ev.eventNo} value={ev.eventNo}>{ev.label} → {ev.targetNodeNo}</option>
                    ))}
                  </select>
                </div>

                {flowFields.map(renderFieldBlock)}
              </div>
            </section>

            {/* Dynamic field sections 01-05 */}
            {SECTION_META.map(sec => {
              const secFields = evaluatedFields.filter(f => f.section === sec.id && !f.hidden)
              if (!secFields.length) return null
              return (
                <section key={sec.id} className="dts-form-group">
                  <div className="dts-form-group-head">
                    <span><code>{sec.code}</code>{sec.title}</span>
                    <span className="dts-field-help">{secFields.filter(f => f.required).length} 项必填</span>
                  </div>
                  <div className="dts-form-group-body">
                    {secFields.map(renderFieldBlock)}
                  </div>
                </section>
              )
            })}
          </section>
        </div>
      )}

      {/* Template append preview modal */}
      {templatePreview && (
        <div className="dts-modal-backdrop" onClick={() => setTemplatePreview(null)}>
          <div className="dts-modal" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
            <div className="dts-modal-head">
              <strong>插入模板预览 · {DTS_TEMPLATES[templatePreview.fieldId].title}</strong>
              <button type="button" className="work-icon" onClick={() => setTemplatePreview(null)}><X size={17}/></button>
            </div>
            <div className="dts-modal-body">
              <p className="dts-field-help">当前字段已有内容，默认将模板追加到末尾，避免覆盖已有记录。方括号占位符不计为已完成。</p>
              <pre className="dts-pretext" style={{ padding: 12, background: '#f5f4ef', borderRadius: 10 }}>
                {DTS_TEMPLATES[templatePreview.fieldId].plainText}
              </pre>
            </div>
            <div className="dts-modal-foot">
              <button type="button" className="dts-op-btn" onClick={() => setTemplatePreview(null)}>取消</button>
              <button type="button" className="dts-op-btn primary" onClick={() => applyTemplate(templatePreview.fieldId, 'append')}>
                追加模板到末尾
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Read-only original text preview modal */}
      {rawModal && (
        <div className="dts-modal-backdrop" onClick={() => setRawModal(null)}>
          <div className="dts-modal" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
            <div className="dts-modal-head">
              <strong>{rawModal.title}</strong>
              <button type="button" className="work-icon" onClick={() => setRawModal(null)}><X size={17}/></button>
            </div>
            <div className="dts-modal-body">
              {rawModal.html ? <SafeHtml html={rawModal.html} dtsNo={rawModal.dtsNo}/> : <pre className="dts-pretext">{rawModal.text}</pre>}
            </div>
            <div className="dts-modal-foot">
              <button type="button" className="dts-op-btn primary" onClick={() => setRawModal(null)}>关闭</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation preview modal before executeTicket */}
      {confirmOpen && config && serializedPreview && (
        <div className="dts-modal-backdrop" onClick={() => { if (!executing) setConfirmOpen(false) }}>
          <div className="dts-modal" role="dialog" aria-modal="true" aria-label="确认走单" onClick={e => e.stopPropagation()}>
            <div className="dts-modal-head">
              <strong>确认走单 · {config.id}</strong>
              <button type="button" className="work-icon" disabled={executing} onClick={() => setConfirmOpen(false)}><X size={17}/></button>
            </div>
            <div className="dts-modal-body">
              <dl className="dts-kv-grid" style={{ marginBottom: 0 }}>
                <div><dt>单号</dt><dd><code>{config.id}</code></dd></div>
                <div><dt>流转方向</dt><dd>{config.currentNodeCode} → {serializedPreview.targetNodeNo} ({selectedEvent?.targetNodeName})</dd></div>
                <div>
                  <dt>处理动作</dt>
                  <dd>
                    {selectedEvent?.label.startsWith(serializedPreview.eventNo)
                      ? selectedEvent.label
                      : <><code>{serializedPreview.eventNo}</code> · {selectedEvent?.label}</>}
                  </dd>
                </div>
                <div><dt>下一步处理人</dt><dd>{String(values.sHandlers || '未指定')}</dd></div>
                <div><dt>测试报告图片</dt><dd>{serializedPreview.reportImageCount} 张有效图片</dd></div>
                <div><dt>附件清单</dt><dd>{serializedPreview.attachments.length ? serializedPreview.attachments.map(a => a.fileName).join('、') : '无'}</dd></div>
              </dl>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong>字段提交与变更核对（{serializedPreview.changes.length} 项变更）</strong>
                  <button type="button" className="dts-copy-btn" onClick={() => setShowRawPayload(s => !s)}>
                    {showRawPayload ? '收起 JSON' : '查看提交 JSON'}
                  </button>
                </div>
                <table className="dts-diff-table">
                  <thead>
                    <tr><th>字段</th><th>当前提交值（含 key 与名称）</th></tr>
                  </thead>
                  <tbody>
                    {evaluatedFields.filter(f => !f.hidden && values[f.fieldId] !== undefined).map(field => (
                      <tr key={field.fieldId}>
                        <td>{field.label}<br/><code>{field.fieldId}</code></td>
                        <td>{formatFieldDisplayValue(field, values[field.fieldId])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {showRawPayload && (
                <pre className="dts-pretext" style={{ padding: 12, background: '#f4f3ee', borderRadius: 10, maxHeight: 220, overflow: 'auto', fontSize: 12 }}>
                  {JSON.stringify({
                    eventNo: serializedPreview.eventNo,
                    targetNodeNo: serializedPreview.targetNodeNo,
                    dtsInfo: serializedPreview.dtsInfo,
                  }, null, 2)}
                </pre>
              )}
            </div>
            <div className="dts-modal-foot">
              <button type="button" className="dts-op-btn" disabled={executing} onClick={() => setConfirmOpen(false)}>返回修改</button>
              <button type="button" className="dts-op-btn primary" disabled={executing} onClick={() => void handleConfirmExecute()}>
                <Check size={14}/>{executing ? '正在提交走单…' : (config.isDemo ? '确认走单（离线演示）' : '确认走单')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unsaved leave guard modal */}
      {leaveGuardOpen && (
        <div className="dts-modal-backdrop" onClick={() => setLeaveGuardOpen(false)}>
          <div className="dts-modal" style={{ width: 'min(480px, 100%)' }} role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
            <div className="dts-modal-head">
              <strong>有未保存的走单修改</strong>
              <button type="button" className="work-icon" onClick={() => setLeaveGuardOpen(false)}><X size={17}/></button>
            </div>
            <div className="dts-modal-body">
              <p>离开当前工作区前，可以选择先保存到 DTS 草稿。放弃本次修改不会删除已有的远端草稿。</p>
            </div>
            <div className="dts-modal-foot">
              <button type="button" className="dts-op-btn" onClick={() => setLeaveGuardOpen(false)}>继续编辑</button>
              <button type="button" className="dts-op-btn" onClick={() => { setLeaveGuardOpen(false); setDirty(false); onBack() }}>
                放弃本次修改
              </button>
              <button
                type="button"
                className="dts-op-btn primary"
                disabled={savingDraft}
                onClick={async () => {
                  const ok = await handleSaveDraft()
                  if (ok) { setLeaveGuardOpen(false); onBack() }
                }}
              >
                <Save size={13}/>保存草稿后离开
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
