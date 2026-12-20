const STRIP_CONTENT_TAGS = /<(script|style|iframe|object|embed|svg|math|noscript|template)[^>]*>[\s\S]*?<\/\1>/gi
const COMMENT_RE = /<!--[\s\S]*?-->/g
const TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*)?\/?>/g
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

const ALLOWED_TAGS = new Set([
  'p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'img',
])

const VOID_TAGS = new Set(['br', 'hr', 'img'])

function escapeAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function textParagraph(text: string): string {
  return `<p>${escapeAttr(text)}</p>`
}

export function isSafeHttpUrl(url: string): boolean {
  const clean = url.trim()
  return /^https?:\/\/[^\s<>"']+$/i.test(clean)
}

export function isSafeRelativeDtsPath(path: string): boolean {
  const clean = path.trim()
  return /^\/[A-Za-z0-9._/-]{1,400}$/.test(clean) && !clean.split('/').includes('..')
}

export function isSafeImageSrc(src: string): boolean {
  const clean = src.trim()
  if (isSafeRelativeDtsPath(clean)) return true
  if (isSafeHttpUrl(clean)) return true
  if (/^blob:https?:\/\/[^\s<>"']+$/i.test(clean)) return true
  if (/^\/api\/dts\/tickets\/[A-Za-z0-9_-]+\/files\?path=/.test(clean)) return true
  return false
}

export function sanitizeDtsHtml(raw: string): string {
  if (!raw) return ''
  const withoutDangerous = raw.replace(COMMENT_RE, '').replace(STRIP_CONTENT_TAGS, '')
  return withoutDangerous.replace(TAG_RE, (full, rawTag: string, rawAttrs = '') => {
    const tag = rawTag.toLowerCase()
    if (!ALLOWED_TAGS.has(tag)) return ''
    if (full.startsWith('</')) return VOID_TAGS.has(tag) ? '' : `</${tag}>`

    const attrs: string[] = []
    const parsed = new Map<string, string>()
    let match: RegExpExecArray | null
    ATTR_RE.lastIndex = 0
    while ((match = ATTR_RE.exec(rawAttrs)) !== null) {
      const name = match[1].toLowerCase()
      const val = match[2] ?? match[3] ?? match[4] ?? ''
      if (!name.startsWith('on')) parsed.set(name, val)
    }

    if (tag === 'a') {
      const href = parsed.get('href') ?? ''
      if (isSafeHttpUrl(href)) {
        attrs.push(`href="${escapeAttr(href.trim())}"`)
        attrs.push('target="_blank"')
        attrs.push('rel="noreferrer noopener"')
      }
    } else if (tag === 'img') {
      const src = parsed.get('src') ?? ''
      if (!isSafeImageSrc(src)) return ''
      attrs.push(`src="${escapeAttr(src.trim())}"`)
      const alt = parsed.get('alt')
      if (alt) attrs.push(`alt="${escapeAttr(alt)}"`)
      const imageId = parsed.get('image-id')
      if (imageId && /^[A-Za-z0-9_-]{1,64}$/.test(imageId)) attrs.push(`image-id="${escapeAttr(imageId)}"`)
      const editorAttr = parsed.get('devui-editorx-image')
      if (editorAttr === 'true') attrs.push('devui-editorx-image="true"')
      const origSrc = parsed.get('data-dts-src')
      if (origSrc && isSafeRelativeDtsPath(origSrc)) attrs.push(`data-dts-src="${escapeAttr(origSrc)}"`)
    } else if (tag === 'th' || tag === 'td') {
      for (const spanAttr of ['colspan', 'rowspan']) {
        const v = parsed.get(spanAttr)
        if (v && /^\d{1,3}$/.test(v)) attrs.push(`${spanAttr}="${v}"`)
      }
    }

    return `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>`
  })
}

export function buildFileProxyUrl(dtsNo: string, relPath: string): string {
  return `/api/dts/tickets/${encodeURIComponent(dtsNo)}/files?path=${encodeURIComponent(relPath)}`
}

export function htmlToPreviewHtml(raw: string, dtsNo: string): string {
  const safe = sanitizeDtsHtml(raw)
  return safe.replace(/<img\b([^>]*)>/gi, (full, attrs: string) => {
    const srcMatch = attrs.match(/\bsrc="([^"]+)"/i)
    if (!srcMatch) return full
    const src = srcMatch[1]
    if (!isSafeRelativeDtsPath(src)) return full
    const proxy = buildFileProxyUrl(dtsNo, src)
    const cleanAttrs = attrs.replace(/\bdata-dts-src="[^"]*"/gi, '').replace(/\bsrc="[^"]*"/i, `src="${escapeAttr(proxy)}" data-dts-src="${escapeAttr(src)}"`)
    return `<img${cleanAttrs}>`
  })
}

export function previewHtmlToDraftHtml(raw: string): string {
  const safe = sanitizeDtsHtml(raw)
  return safe.replace(/<img\b([^>]*)>/gi, (full, attrs: string) => {
    const origMatch = attrs.match(/\bdata-dts-src="([^"]+)"/i)
    if (origMatch && isSafeRelativeDtsPath(origMatch[1])) {
      const restored = attrs
        .replace(/\bsrc="[^"]*"/i, `src="${escapeAttr(origMatch[1])}"`)
        .replace(/\s*\bdata-dts-src="[^"]*"/gi, '')
      return `<img${restored}>`
    }
    const proxyMatch = attrs.match(/\bsrc="\/api\/dts\/tickets\/[^/]+\/files\?path=([^"&]+)"/i)
    if (proxyMatch) {
      try {
        const decoded = decodeURIComponent(proxyMatch[1])
        if (isSafeRelativeDtsPath(decoded)) {
          const restored = attrs
            .replace(/\bsrc="[^"]*"/i, `src="${escapeAttr(decoded)}"`)
            .replace(/\s*\bdata-dts-src="[^"]*"/gi, '')
          return `<img${restored}>`
        }
      } catch {
        return full
      }
    }
    return full
  })
}

export interface RichTextImageInfo {
  src: string
  imageId: string
  isBlob: boolean
  isRelative: boolean
}

export function extractRichTextImages(html: string): RichTextImageInfo[] {
  if (!html) return []
  const draft = previewHtmlToDraftHtml(html)
  const list: RichTextImageInfo[] = []
  const imgRe = /<img\b([^>]*)>/gi
  let match: RegExpExecArray | null
  while ((match = imgRe.exec(draft)) !== null) {
    const attrs = match[1]
    const src = attrs.match(/\bsrc="([^"]+)"/i)?.[1] ?? ''
    const imageId = attrs.match(/\bimage-id="([^"]+)"/i)?.[1] ?? ''
    if (!src) continue
    list.push({
      src,
      imageId,
      isBlob: /^blob:/i.test(src),
      isRelative: isSafeRelativeDtsPath(src),
    })
  }
  return list
}

export function stripHtmlText(html: string): string {
  if (!html) return ''
  return html
    .replace(STRIP_CONTENT_TAGS, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replace(/\u00a0/g, ' ')
    .trim()
}

export interface ExtractedLogLink {
  url: string
  label: string
  source: string
}

export function extractLogLinks(detailDesc: string, autoLog = '', logfilesAndKeywords = ''): ExtractedLogLink[] {
  const seen = new Set<string>()
  const out: ExtractedLogLink[] = []

  function scan(text: string, source: string) {
    if (!text) return
    const urlRe = /https?:\/\/[^\s<>"'）)]+/gi
    let match: RegExpExecArray | null
    while ((match = urlRe.exec(text)) !== null) {
      const url = match[0].replace(/[.,;，。；]+$/, '')
      if (!isSafeHttpUrl(url) || seen.has(url)) continue
      seen.add(url)
      const tail = url.split('/').filter(Boolean).at(-1) || url
      out.push({ url, label: tail.length > 48 ? tail.slice(0, 45) + '…' : tail, source })
    }
  }

  scan(autoLog, 'autoLog')
  scan(logfilesAndKeywords, 'logfilesAndKeywords')
  scan(detailDesc, '问题详情正文')
  return out
}

export interface ModifyDocSegment {
  type: 'mr' | 'link' | 'text'
  text: string
  url?: string
  label?: string
}

export function parseMrLinks(modifyDocument: string): ModifyDocSegment[] {
  if (!modifyDocument) return []
  const segments: ModifyDocSegment[] = []
  const urlRe = /https?:\/\/[^\s<>"']+/gi
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = urlRe.exec(modifyDocument)) !== null) {
    if (match.index > cursor) {
      segments.push({ type: 'text', text: modifyDocument.slice(cursor, match.index) })
    }
    const url = match[0]
    const mrMatch = url.match(/\/merge_requests\/(\d+)/i)
    if (mrMatch) {
      segments.push({ type: 'mr', text: url, url, label: `MR !${mrMatch[1]}` })
    } else {
      segments.push({ type: 'link', text: url, url, label: url })
    }
    cursor = match.index + url.length
  }
  if (cursor < modifyDocument.length) {
    segments.push({ type: 'text', text: modifyDocument.slice(cursor) })
  }
  return segments
}
