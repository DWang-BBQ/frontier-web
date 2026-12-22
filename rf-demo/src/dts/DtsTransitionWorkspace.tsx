import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Copy, ExternalLink,
  FilePlus2, FileText, Paperclip, PanelLeftClose, PanelLeftOpen, RefreshCw, Save, Trash2, X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { executeDtsTicket, fetchDtsDetail, fetchDtsTransitionConfig, saveDtsDraft } from './api'
import { DtsCascader } from './DtsCascader'
import { DtsRichTextEditor } from './DtsRichTextEditor'
import { DtsSearchableSelect } from './DtsSearchableSelect'
import { DtsTemplatePicker } from './DtsTemplatePicker'
import { rememberReportFlags, restoreReportFlags } from './draftReports'
import { bodyIds, loadPresets, presetPatch, type DtsPreset } from './presets'
import { DtsReferences } from './DtsReferences'
import {
  displayFieldLabel, evaluateFields, formatFieldDisplayValue, isFieldFilled, mergeDraftValues, serializeDtsPayload, validateTransition,
  hasCompleteDependencyParentValues,
  normalizeCascadeValues,
  type EvaluatedField, type ValidationIssue,
} from './engine'
import { pruneDependentValues, resolveDependencyValue } from './dependency'
import { DEMO_HANDLER_DIRECTORY, OFFLINE_DTS_TICKETS } from './fixtures'
import { extractLogLinks, htmlToPreviewHtml, parseMrLinks } from './html'
import {
  checkTestEvidence, DTS_TEMPLATES, hasSubstantiveContent, HUMAN_REVIEW_LABELS,
  humanReviewStatus, isHumanReviewField, type HumanReviewFieldId, type TemplateBodies,
} from './templates'
import { useDtsFieldOptions } from './useDtsFieldOptions'
import type {
  DtsAttachmentItem,
  DtsFieldOption,
  DtsTicketDetail, DtsTransitionConfig,
} from './types'
import './dts.css'

interface Props {
  dtsNo: string
  copy: (text: string, message?: string) => void
  notify: (message: string) => void
  onBack: () => void
  onAfterSaveDraft?: (dtsNo: string) => void
  onAfterExecute?: (dtsNo: string) => void
}

function groupOf(field: EvaluatedField) {
  if (field.section === 'flow' || field.section === 'other') return 'quick'
  return field.section === 'test' ? 'test' : 'dev'
}

function collectBodies(items: DtsPreset[], previous: TemplateBodies = {}): TemplateBodies {
  const bodies = { ...previous }
  for (const item of items) {
    for (const [id, body] of Object.entries(item.values)) {
      if (!bodies[id]?.includes(body)) bodies[id] = [...(bodies[id] ?? []), body]
    }
  }
  return bodies
}

function SafeHtml({ html, dtsNo }: { html: string; dtsNo: string }) {
  const safe = useMemo(() => htmlToPreviewHtml(html, dtsNo), [html, dtsNo])
  if (!safe) return <p className="dts-field-help">暂无内容。</p>
  return <div className="dts-richtext" dangerouslySetInnerHTML={{ __html: safe }}/>
}

export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSaveDraft, onAfterExecute }: Props) {
  const [config, setConfig] = useState<DtsTransitionConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [values, setValues] = useState<Record<string, unknown>>({})
  const [confirmedFields, setConfirmedFields] = useState<Record<string, boolean>>({})
  const [dirty, setDirty] = useState(false)
  const [presets, setPresets] = useState<DtsPreset[] | null>([])
  const [templateBodies, setTemplateBodies] = useState<TemplateBodies>({})
  const [quickOpen, setQuickOpen] = useState(true)
  const [focused, setFocused] = useState(false)
  const [page, setPage] = useState<'dev' | 'test'>('dev')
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
  const [leftPct, setLeftPct] = useState(29)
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
  const savingDraftRef = useRef(false)
  const executingRef = useRef(false)
  const [actionFeedback, setActionFeedback] = useState<{ tone: 'ok' | 'error' | 'warn'; text: string } | null>(null)
  const [handlerQuery, setHandlerQuery] = useState('')
  const [copied, setCopied] = useState(false)

  const loadConfig = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const cfg = await fetchDtsTransitionConfig(dtsNo)
      setConfig({ ...cfg, initialValues: normalizeCascadeValues(cfg.fields, cfg.initialValues) })
      const merged = mergeDraftValues(cfg.initialValues, cfg.draft, cfg.currentNodeCode, cfg.currentHandler)
      if (merged.applied && !merged.mismatchReason && Array.isArray(cfg.draft?.values.sAttachment)) {
        merged.values.sAttachment = restoreReportFlags(cfg, cfg.draft.values.sAttachment)
      }
      if (merged.values.eventNo == null && cfg.events[0]?.eventNo) {
        merged.values.eventNo = cfg.events[0].eventNo
      }
      merged.values = normalizeCascadeValues(cfg.fields, merged.values)
      setValues(merged.values)
      let local: DtsPreset[] | null = null
      try { local = loadPresets(cfg.currentNodeCode) } catch { /* Keep the editor usable without browser storage. */ }
      setPresets(local)
      setTemplateBodies(collectBodies(local ?? []))
      setQuickOpen(!merged.applied || !merged.values.eventNo || evaluateFields(cfg.fields, merged.values)
        .some(f => groupOf(f) === 'quick' && !f.hidden && f.required && !isFieldFilled(f, merged.values[f.fieldId])))
      setPage('dev')
      setConfirmedFields({})
      setDirty(false)
      setIssues([])
      setDraftMeta({
        applied: merged.applied,
        source: cfg.draft?.source || '',
        updatedAt: cfg.draft?.updatedAt || '',
        conflicts: merged.conflicts.map(id => {
          const field = cfg.fields.find(f => f.fieldId === id)
          return field ? displayFieldLabel(field) : id === 'eventNo' ? '处理方式' : '其他属性'
        }),
        mismatchReason: merged.mismatchReason,
      })
      const firstRelated = cfg.detail?.relatedTickets[0]?.id || (cfg.isDemo && OFFLINE_DTS_TICKETS.find(t => t.id !== dtsNo)?.id) || ''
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
  const { options: dynamicOptions, loading: dynamicLoading, errors: dynamicErrors, retry } = useDtsFieldOptions(
    config?.isDemo ? [] : evaluatedFields, values,
  )

  const selectedEvent = useMemo(
    () => config?.events.find(ev => ev.eventNo === values.eventNo),
    [config, values.eventNo],
  )

  const serializedPreview = useMemo(
    () => config ? serializeDtsPayload(evaluatedFields, values, config.initialValues, selectedEvent, { templateBodies }) : null,
    [config, evaluatedFields, values, selectedEvent, templateBodies],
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
    return checkTestEvidence(values.sTestReport, atts, templateBodies)
  }, [values.sTestReport, values.sAttachment, templateBodies])

  const activeReference = refTab === 'current' ? (config?.detail ?? null) : refDetail
  const activeRefLogLinks = useMemo(
    () => activeReference ? extractLogLinks(activeReference.detailDesc, activeReference.autoLog, activeReference.logfilesAndKeywords) : [],
    [activeReference],
  )

  function updateField(fieldId: string, nextVal: unknown) {
    setValues(prev => pruneDependentValues(evaluatedFields, { ...prev, [fieldId]: nextVal }, fieldId))
    setDirty(true)
    setActionFeedback(null)
    if (isHumanReviewField(fieldId)) {
      setConfirmedFields(prev => ({ ...prev, [fieldId]: false }))
    }
    setIssues(prev => prev.filter(i => i.fieldId !== fieldId))
  }

  function prefill(item: DtsPreset) {
    if (!config?.canEdit || savingDraft || executing) return
    const patch = presetPatch(item, config.currentNodeCode, evaluatedFields, values)
    const count = Object.keys(patch).length
    if (!count) {
      notify('没有可预填的空项，已保留现有内容。')
      return
    }
    setValues(prev => ({ ...prev, ...patch }))
    setConfirmedFields(prev => ({ ...prev, ...Object.fromEntries(Object.keys(patch).map(id => [id, false])) }))
    setIssues(prev => prev.filter(issue => !Object.hasOwn(patch, issue.fieldId)))
    setDirty(true)
    setActionFeedback(null)
    notify('已用「' + item.name + '」预填 ' + count + ' 项，请补充实际内容。')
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
    if (!config?.canEdit || !serializedPreview || savingDraftRef.current || executingRef.current) return false
    savingDraftRef.current = true
    setSavingDraft(true)
    setActionFeedback(null)
    try {
      const draft = serializeDtsPayload(evaluatedFields, values, config.initialValues, selectedEvent, { draft: true })
      const res = await saveDtsDraft(
        config.id,
        {
          eventNo: draft.eventNo,
          expectedNodeNo: config.currentNodeCode,
          targetNodeNo: draft.targetNodeNo,
          dtsInfo: draft.dtsInfo,
        },
        { isDemo: config.isDemo, handler: config.currentHandler },
      )
      const flagsSaved = rememberReportFlags(config, draft.attachments)
      setDirty(false)
      setDraftMeta(prev => ({
        ...prev,
        applied: true,
        source: res.isDemo ? '本地演示草稿（离线模式）' : '远端 DTS 草稿',
        updatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
        conflicts: [],
      }))
      setActionFeedback({
        tone: flagsSaved ? 'ok' : 'warn',
        text: !flagsSaved ? '草稿已保存，浏览器无法保留测试报告标记。下次打开请重新核对。' : res.isDemo
          ? '已保存到本地演示草稿（重新进入工作区可验证字段与附件恢复，节点保持不变）。'
          : '已保存到远端 DTS 草稿，节点保持不变。',
      })
      onAfterSaveDraft?.(config.id)
      return true
    } catch (err) {
      setActionFeedback({ tone: 'error', text: err instanceof Error ? err.message : '保存草稿失败，已保留当前输入。' })
      return false
    } finally {
      savingDraftRef.current = false
      setSavingDraft(false)
    }
  }

  function handleNextStep() {
    if (!config) return
    const found = validateTransition(evaluatedFields, values, selectedEvent, {
      currentNodeCode: config.currentNodeCode,
      templateBodies,
    })
    if (selectedEvent && (!selectedEvent.targetNodeNo || !config.currentNodeCode)) {
      found.push({ fieldId: 'eventNo', section: 'flow', message: '节点信息不完整，请刷新核对。' })
    }
    setIssues(found)
    if (found.length > 0) {
      setActionFeedback({ tone: 'error', text: `共有 ${found.length} 项校验未通过，请先定位修复标红字段。` })
      const firstId = found[0].fieldId
      const first = evaluatedFields.find(f => f.fieldId === firstId)
      const group = first ? groupOf(first) : 'quick'
      setMobilePane('edit')
      if (group === 'quick') setQuickOpen(true)
      else setPage(group)
      requestAnimationFrame(() => document.getElementById('dts-field-' + firstId)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
      return
    }
    setActionFeedback(null)
    setShowRawPayload(false)
    setConfirmOpen(true)
  }

  async function handleConfirmExecute() {
    if (!config?.canEdit || !selectedEvent || !serializedPreview || executingRef.current || savingDraftRef.current) return
    executingRef.current = true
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
      rememberReportFlags(config, [])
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
      executingRef.current = false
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
    const disabled = !config?.canEdit || Boolean(field.readonly) || field.editable === false || savingDraft || executing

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
            title={typeof val === 'string' ? val : undefined}
            placeholder={field.placeholder || '姓名 工号（多人用英文分号分隔）'}
            onChange={e => updateField(field.fieldId, e.target.value)}
          />
          {!disabled && config?.isDemo && (
            <details>
              <summary className="dts-field-help">查找演示处理人</summary>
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
            </details>
          )}
        </div>
      )
    }

    if (field.control === 'boolean' && field.fieldId === 'bIsNoModify') {
      return <select className="dts-select" aria-label="代码修改情况" disabled={disabled}
        value={typeof val === 'boolean' ? String(val) : ''}
        onChange={e => updateField(field.fieldId, e.target.value === 'true')}>
        <option value="" disabled>请选择…</option>
        <option value="false">有代码修改</option>
        <option value="true">无需修改代码</option>
      </select>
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
            是
          </label>
          <label className="dts-radio-pill" data-active={val === false}>
            <input type="radio" name={field.fieldId} disabled={disabled} checked={val === false} onChange={() => updateField(field.fieldId, false)}/>
            否
          </label>
          <label className="dts-radio-pill" data-active={val === null}>
            <input type="radio" name={field.fieldId} disabled={disabled} checked={val === null} onChange={() => updateField(field.fieldId, null)}/>
            暂未指定
          </label>
        </div>
      )
    }

    if (field.control === 'cascade') {
      const levelOptions: Record<string, DtsFieldOption[]> = {}
      const levelLoading: Record<string, boolean> = {}
      const levelErrors: Record<string, string> = {}
      const levelDisabled: Record<string, boolean> = {}
      for (const [levelKey] of Object.entries(field.cascadeDependencies ?? {})) {
        const requestId = `${field.fieldId}.${levelKey}`
        levelOptions[levelKey] = dynamicOptions[requestId] ?? []
        levelLoading[levelKey] = Boolean(dynamicLoading[requestId])
        levelErrors[levelKey] = dynamicErrors[requestId] ?? ''
        const dependency = field.cascadeDependencies?.[levelKey]
        const parentFields = dependency?.parentFields ?? []
        const parentValues = parentFields.map(parent => resolveDependencyValue(parent, values, evaluatedFields))
        levelDisabled[levelKey] = Boolean(parentFields.length) && !hasCompleteDependencyParentValues(parentFields, parentValues)
      }
      return (
        <>
          <DtsCascader
            field={field}
            value={val}
            disabled={disabled}
            levelOptions={levelOptions}
            levelLoading={levelLoading}
            levelErrors={levelErrors}
            levelDisabled={levelDisabled}
            onChange={next => updateField(field.fieldId, next)}
            onRetry={levelKey => retry(`${field.fieldId}.${levelKey}`)}
          />
        </>
      )
    }

    if (field.control === 'select') {
      const options = dynamicOptions[field.fieldId]?.length ? dynamicOptions[field.fieldId] : field.options
      const loading = Boolean(dynamicLoading[field.fieldId])
      const error = dynamicErrors[field.fieldId]
      return (
        <DtsSearchableSelect
          value={typeof val === 'string' ? val : ''}
          options={options}
          disabled={disabled || (!options.length && !loading && !error)}
          loading={loading}
          error={error}
          placeholder={loading ? '正在获取选项…' : options.length ? '请选择…' : '暂无可选项'}
          ariaLabel={field.label}
          onChange={next => updateField(field.fieldId, next)}
          onRetry={error ? () => retry(field.fieldId) : undefined}
        />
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
        title={typeof val === 'string' ? val : undefined}
        disabled={disabled}
        placeholder={field.placeholder}
        value={typeof val === 'string' ? val : ''}
        onChange={e => updateField(field.fieldId, e.target.value)}
      />
    )
  }

  function renderFieldBlock(field: EvaluatedField) {
    const isHuman = isHumanReviewField(field.fieldId)
    const humanState = isHuman ? humanReviewStatus(field.fieldId, values[field.fieldId], Boolean(confirmedFields[field.fieldId]), templateBodies) : null
    const err = issueByField.get(field.fieldId)
    const canConfirm = isHuman && hasSubstantiveContent(field.fieldId, values[field.fieldId], templateBodies)
    const editable = config?.canEdit && !field.readonly && field.editable !== false && !savingDraft && !executing
    const showEvidenceBar = field.fieldId === 'sTestReport' && config?.currentNodeCode === 'DTS009' && selectedEvent?.eventNo === 'DTSE0910' && values.bIsNoModify === false

    return (
      <div key={field.fieldId} id={`dts-field-${field.fieldId}`} className="dts-field" data-control={field.control}>
        <div className="dts-field-head">
          <div className="dts-field-label" title={field.fieldId}>
            <span>{displayFieldLabel(field)}</span>
            {field.required && <span className="req" title="远端必填">*</span>}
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
            {isHuman && editable && (
              <>
                <button
                  type="button"
                  className="dts-copy-btn"
                  onClick={() => requestInsertTemplate(field.fieldId as HumanReviewFieldId)}
                >
                  <FilePlus2 size={12}/>内置提纲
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

        {field.fieldId === 'sTestReport' && field.control === 'richtext' && editable
          && !config.isDemo && config.id === dtsNo && <DtsReferences
            dtsNo={dtsNo} current={typeof values.sTestReport === 'string' ? values.sTestReport : ''}
            disabled={savingDraft || executing || confirmOpen || loading}
            onChange={value => updateField('sTestReport', value)}
          />}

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

  const visible = evaluatedFields.filter(f => !f.hidden && f.fieldId !== 'eventNo')
  const flowFields = visible.filter(f => groupOf(f) === 'quick')
  const incomplete = flowFields.some(f => f.required && !isFieldFilled(f, values[f.fieldId])) || !selectedEvent
  const groups = (['dev', 'test'] as const).map(id => {
    const fields = visible.filter(f => groupOf(f) === id)
    const ordered = bodyIds.flatMap(key => fields.filter(f => f.fieldId === key))
    return {
      id, label: id === 'dev' ? '开发处理' : '测试与澄清',
      fields: [...ordered, ...fields.filter(f => !ordered.includes(f))],
      pending: fields.filter(f => isHumanReviewField(f.fieldId) && !confirmedFields[f.fieldId]).length,
      errors: fields.filter(f => issueByField.has(f.fieldId)).length,
    }
  }).filter(g => g.fields.length)
  const activeGroup = groups.find(g => g.id === page) ?? groups[0]

  return (
    <div className="dts-ws">
      <header className="dts-ws-bar">
        <div className="dts-ws-bar-left">
          <button type="button" className="dts-ws-back" onClick={handleBackClick}>
            <ArrowLeft size={15}/>返回列表
          </button>
          <div className="dts-id-group">
            <code className="dts-id-code">{dtsNo}</code>
            <button type="button" className="dts-copy-btn" onClick={handleCopyId} aria-label={`复制单号 ${dtsNo}`}>
              {copied ? <Check size={12}/> : <Copy size={12}/>}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
          {config?.isDemo && <span className="dts-badge">离线演示模式</span>}
          {dirty ? <span className="dts-badge" data-tone="warn">有未保存的修改</span>
            : draftMeta.applied ? <span className="dts-badge" data-tone="ok">已同步草稿</span> : null}
        </div>
        <div className="dts-ws-bar-right">
          <button type="button" className="dts-op-btn dts-focus-toggle" aria-pressed={focused} onClick={() => setFocused(!focused)}>
            {focused ? <PanelLeftOpen size={15}/> : <PanelLeftClose size={15}/>}
            {focused ? '显示原单' : '专注填写'}
          </button>
          <button type="button" className="dts-op-btn" onClick={() => void loadConfig()} disabled={loading || dirty || savingDraft || executing} title={dirty ? '请先保存草稿，避免丢失修改' : undefined}>
            <RefreshCw size={13}/>刷新配置
          </button>
          <button
            type="button"
            className="dts-op-btn"
            disabled={!config?.canEdit || loading || !!loadError || savingDraft || executing}
            onClick={() => void handleSaveDraft()}
          >
            <Save size={13}/>{savingDraft ? '保存中…' : '保存到 DTS 草稿'}
          </button>
          <button
            type="button"
            className="dts-op-btn primary"
            disabled={!config?.canEdit || loading || !!loadError || savingDraft || executing}
            onClick={handleNextStep}
          >
            核对走单<ArrowRight size={14}/>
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
        <div className="dts-ws-split" data-focused={focused} ref={splitRef}>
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
                <div className="dts-ref-heading">
                  <div className="dts-badges">
                    <code className="dts-id-code">{activeReference.id}</code>
                    <span className="dts-badge">{activeReference.statusCode || activeReference.flowStateName}</span>
                    {refTab === 'history' && <span className="dts-badge">仅对照 · 不复制结论</span>}
                  </div>
                  <h2>{activeReference.title}</h2>
                </div>

                <details className="dts-ref-acc" open>
                  <summary><span>问题现象与操作步骤</span><FileText size={13}/></summary>
                  <div className="dts-ref-acc-body">
                    <div className="dts-ref-condition">
                      <strong>复现条件</strong>{activeReference.recurrenceCondition || '未单独填写'}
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
                <div className="dts-flow-node">
                  <small>当前节点 <code>{config.currentNodeCode}</code></small>
                  <strong>{config.currentNodeName}</strong>
                </div>
                {selectedEvent && (
                  <>
                    <ArrowRight size={18} aria-hidden="true"/>
                    <div className="dts-flow-node">
                      <small>下一节点 <code>{selectedEvent.targetNodeNo}</code></small>
                      <strong>{selectedEvent.targetNodeName}</strong>
                    </div>
                  </>
                )}
              </div>
              <div className="dts-flow-product">
                <span>{config.product}</span>
                <code>{config.version}</code>
              </div>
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
                  <strong>已恢复草稿</strong> · {draftMeta.source}
                  {draftMeta.updatedAt && <time> · {draftMeta.updatedAt}</time>}
                  <span>，请逐项核对内容。</span>
                  {draftMeta.mismatchReason && <div>{draftMeta.mismatchReason}</div>}
                  {draftMeta.conflicts.length > 0 && (
                    <div>以下字段与初始值不同，当前显示草稿内容，请核对{draftMeta.conflicts.join('、')}。</div>
                  )}
                </div>
              </div>
            )}

            {actionFeedback && (
              <div className="dts-ws-banner" data-tone={actionFeedback.tone}>
                <span>{actionFeedback.text}</span>
              </div>
            )}

            <section className="dts-quick">
              <div className="dts-quick-head">
                {quickOpen ? <strong>流转信息</strong> : (
                  <dl className="dts-quick-summary">
                    <div><dt>处理方式</dt><dd>{selectedEvent?.label.replace(/^DTSE\d+\s*·\s*/, '') || '未选择'}</dd></div>
                    {!!values.sHandlers && <div><dt>下一步处理人</dt><dd>{String(values.sHandlers)}</dd></div>}
                    {typeof values.bIsNoModify === 'boolean' && <div><dt>代码修改情况</dt><dd>{values.bIsNoModify ? '无需修改代码' : '有代码修改'}</dd></div>}
                  </dl>
                )}
                <button type="button" className="dts-copy-btn" aria-expanded={quickOpen}
                  disabled={quickOpen && incomplete && config.canEdit} onClick={() => setQuickOpen(!quickOpen)}>
                  {quickOpen ? config.canEdit ? '完成快填' : '收起' : '调整'}
                </button>
              </div>
              {quickOpen && <div className="dts-quick-grid">
                <div className="dts-field" id="dts-field-eventNo">
                  <div className="dts-field-head">
                    <div className="dts-field-label">
                      <span>处理方式</span><span className="req">*</span>
                    </div>
                  </div>
                  <DtsSearchableSelect
                    value={typeof values.eventNo === 'string' ? values.eventNo : ''}
                    options={config.events.map(event => ({
                      key: event.eventNo,
                      label: event.label.replace(/^DTSE\d+\s*·\s*/, ''),
                    })) satisfies DtsFieldOption[]}
                    disabled={!config.canEdit || !config.events.length || savingDraft || executing}
                    placeholder="请选择处理方式"
                    ariaLabel="处理方式"
                    onChange={next => updateField('eventNo', next)}
                  />
                  {issueByField.has('eventNo') && <p className="dts-field-err">{issueByField.get('eventNo')}</p>}
                </div>

                {flowFields.map(renderFieldBlock)}
              </div>}
            </section>
            <div className="dts-write-head">
              <div className="dts-write-tabs" role="group" aria-label="走单正文">
                {groups.map(g => <button type="button" key={g.id} aria-pressed={g === activeGroup} onClick={() => setPage(g.id)}>
                  {g.label}
                  {g.errors ? <small className="dts-field-err">{g.errors} 项待修正</small>
                    : g.pending ? <small>{g.pending} 项待核对</small> : null}
                </button>)}
              </div>
              {config.canEdit && <DtsTemplatePicker nodeCode={config.currentNodeCode} presets={presets}
                disabled={savingDraft || executing} onApply={prefill}
                onSave={items => {
                  setPresets(items)
                  setTemplateBodies(prev => collectBodies(items, prev))
                  notify('本地模板已更新，选择模板即可预填空项。')
                }}/>}
            </div>
            {groups.map(g => <section className="dts-write-fields" key={g.id} hidden={g !== activeGroup} aria-label={g.label}>
              {g.fields.map(renderFieldBlock)}
            </section>)}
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
          <div className="dts-modal dts-confirm" role="dialog" aria-modal="true" aria-label="确认走单" onClick={e => e.stopPropagation()}>
            <div className="dts-modal-head">
              <strong>确认走单 · {config.id}</strong>
              <button type="button" className="dts-copy-btn" aria-expanded={showRawPayload} onClick={() => setShowRawPayload(s => !s)}>
                {showRawPayload ? '返回中文预览' : '查看提交 JSON'}
              </button>
              <button type="button" className="work-icon" aria-label="关闭确认走单" disabled={executing} onClick={() => setConfirmOpen(false)}><X size={17}/></button>
            </div>
            <div className="dts-modal-body" key={showRawPayload ? 'raw' : 'preview'}>
              {showRawPayload ? (
                <pre className="dts-pretext dts-submit-json">{JSON.stringify({
                  eventNo: serializedPreview.eventNo,
                  expectedNodeNo: config.currentNodeCode,
                  targetNodeNo: serializedPreview.targetNodeNo,
                  dtsInfo: serializedPreview.dtsInfo,
                }, null, 2)}</pre>
              ) : <>
                <dl className="dts-kv-grid">
                  <div>
                    <dt>流转方向</dt>
                    <dd>{config.currentNodeName || config.currentNodeCode} → {selectedEvent?.targetNodeName || serializedPreview.targetNodeNo}</dd>
                  </div>
                  <div><dt>处理方式</dt><dd>{selectedEvent?.label.replace(/^DTSE\d+\s*·\s*/, '')}</dd></div>
                  <div><dt>下一步处理人</dt><dd>{String(serializedPreview.dtsInfo.sHandlers || '未指定')}</dd></div>
                </dl>
                {[{ id: 'quick', label: '流转信息', fields: flowFields }, ...groups].map(group => {
                  const fields = group.fields.filter(f => f.fieldId !== 'sHandlers' && Object.hasOwn(serializedPreview.dtsInfo, f.fieldId))
                  if (!fields.length) return null
                  return <section key={group.id}>
                    <h3>{group.label}</h3>
                    <dl className="dts-confirm-fields">
                      {fields.map(field => {
                        const id = field.fieldId
                        const val = serializedPreview.dtsInfo[id]
                        return <div key={id}>
                          <dt>{displayFieldLabel(field)}
                            {isHumanReviewField(id) && <small>
                              {HUMAN_REVIEW_LABELS[humanReviewStatus(id, val, !!confirmedFields[id], templateBodies)]}
                            </small>}
                          </dt>
                          <dd>
                            {field.control === 'richtext' && typeof val === 'string'
                              ? <SafeHtml html={val} dtsNo={dtsNo}/>
                              : field.control === 'multiline' ? <pre className="dts-pretext">{String(val ?? '')}</pre>
                              : field.control === 'attachment' && id === 'sAttachment'
                                ? serializedPreview.attachments.length ? serializedPreview.attachments.map(file =>
                                  <div key={file.fileUrl}>{file.fileName}{file.isTestReport && '（测试报告）'}</div>) : '无附件'
                                : formatFieldDisplayValue(field, field.control === 'cascade' ? values[id] : val, dynamicOptions)}
                            {id === 'sTestReport' && <div className="dts-field-help">截图 {serializedPreview.reportImageCount} 张</div>}
                          </dd>
                        </div>
                      })}
                    </dl>
                  </section>
                })}
              </>}
            </div>
            <div className="dts-modal-foot">
              <span className="dts-field-help">本次变更 {serializedPreview.changes.length} 项</span>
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
