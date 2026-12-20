import { ImagePlus } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { templateHtml } from './presets'
import { extractRichTextImages, htmlToPreviewHtml, previewHtmlToDraftHtml, sanitizeDtsHtml, textParagraph } from './html'

interface Props {
  dtsNo: string
  value: string
  placeholder?: string
  disabled?: boolean
  isDemo?: boolean
  templateMode?: boolean
  onChange: (nextHtml: string) => void
  onNotice?: (message: string) => void
}

export function DtsRichTextEditor({ dtsNo, value, placeholder, disabled, isDemo, templateMode, onChange, onNotice }: Props) {
  const editorRef = useRef<HTMLDivElement>(null)
  const lastEmittedRef = useRef(value)

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    if (value !== lastEmittedRef.current || el.innerHTML === '') {
      const preview = htmlToPreviewHtml(value, dtsNo)
      if (el.innerHTML !== preview) {
        el.innerHTML = preview
      }
      lastEmittedRef.current = value
    }
  }, [value, dtsNo])

  function emitFromDom() {
    const el = editorRef.current
    if (!el) return
    const nextDraftHtml = templateMode && el.childElementCount === 0
      ? el.textContent ? textParagraph(el.textContent) : ''
      : previewHtmlToDraftHtml(el.innerHTML)
    if (nextDraftHtml === lastEmittedRef.current) return
    lastEmittedRef.current = nextDraftHtml
    onChange(nextDraftHtml)
  }

  function insertSafeHtmlAtCaret(html: string) {
    const el = editorRef.current
    if (!el || disabled) return
    el.focus()
    const clean = htmlToPreviewHtml(html, dtsNo)
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0)
      range.deleteContents()
      const frag = range.createContextualFragment(clean)
      const last = frag.lastChild
      range.insertNode(frag)
      if (last) {
        range.setStartAfter(last)
        range.collapse(true)
        sel.removeAllRanges()
        sel.addRange(range)
      }
    } else {
      el.innerHTML = (el.innerHTML ? el.innerHTML : '') + clean
    }
    emitFromDom()
  }

  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    if (disabled) return
    const items = Array.from(e.clipboardData.items)
    if (templateMode) {
      e.preventDefault()
      const text = e.clipboardData.getData('text/html') || e.clipboardData.getData('text/plain')
      if (text) insertSafeHtmlAtCaret(templateHtml(text))
      return
    }
    const imageItem = items.find(item => item.type.startsWith('image/'))
    if (imageItem) {
      e.preventDefault()
      if (isDemo) {
        const imgs = extractRichTextImages(value)
        const nextIdx = imgs.length
        const stamp = new Date().toISOString().slice(0, 7).replace('-', '')
        const demoPath = `/${stamp}/pasted-screenshot-${nextIdx + 1}.png`
        insertSafeHtmlAtCaret(
          `<p><img src="${demoPath}" image-id="img${nextIdx}" devui-editorx-image="true" alt="粘贴截图 ${nextIdx + 1}"></p>`,
        )
        onNotice?.(`离线演示：已模拟上传截图并写入相对路径 ${demoPath}（生产环境将调用上传授权接口发送至 DTS）。`)
      } else {
        onNotice?.('图片上传将在 P3 接入 getUploadAuthCode 接口；当前禁止把临时 blob: 地址直接写入草稿。')
      }
      return
    }

    const html = e.clipboardData.getData('text/html')
    if (html) {
      e.preventDefault()
      insertSafeHtmlAtCaret(sanitizeDtsHtml(html))
    }
  }

  function insertDemoImage() {
    if (disabled) return
    const imgs = extractRichTextImages(value)
    const nextIdx = imgs.length
    const stamp = new Date().toISOString().slice(0, 7).replace('-', '')
    const demoPath = `/${stamp}/verify-capture-${nextIdx + 1}.png`
    insertSafeHtmlAtCaret(
      `<p><img src="${demoPath}" image-id="img${nextIdx}" devui-editorx-image="true" alt="测试验证截图 ${nextIdx + 1}"></p>`,
    )
    onNotice?.(`已插入模拟测试截图引用 ${demoPath}`)
  }

  const images = extractRichTextImages(value)
  const validImgCount = images.filter(i => i.isRelative && !i.isBlob).length
  const blobCount = images.filter(i => i.isBlob).length

  return (
    <div className="dts-rt-editor">
      {!templateMode && <div className="dts-rt-toolbar">
        <span>{isDemo ? '可粘贴富文本或模拟截图' : '可粘贴富文本'}</span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          {validImgCount > 0 && <span className="dts-badge" data-tone="ok">图片 {validImgCount} 张</span>}
          {blobCount > 0 && <span className="dts-badge" data-tone="danger">含未上传临时图 {blobCount} 张</span>}
          {isDemo && !disabled && (
            <button type="button" className="dts-copy-btn" onClick={insertDemoImage}>
              <ImagePlus size={12}/>模拟插入测试图
            </button>
          )}
        </div>
      </div>}
      <div
        ref={editorRef}
        className="dts-rt-editable"
        contentEditable={!disabled}
        suppressContentEditableWarning
        data-placeholder={placeholder || '请输入内容…'}
        onInput={emitFromDom}
        onDrop={e => { if (templateMode) e.preventDefault() }}
        onPaste={handlePaste}
      />
    </div>
  )
}
