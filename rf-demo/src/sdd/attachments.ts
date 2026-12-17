export interface RequirementFile { name: string; text: string }

export const TEXT_FILES = '.md,.markdown,.txt,.csv'
export const DOCUMENTS = '.docx,.xlsx,.pdf'
export const MAX_CHARS = 64000
const count = (text: string) => Array.from(text).length

// Match CreateSdd.combined including file headings, separators and non-BMP characters.
export function requirementLength(description: string, attachments: RequirementFile[]) {
  const parts = description.trim() ? [description.trim()] : []
  for (const file of attachments) parts.push('【需求附件 · ' + file.name + '】\n' + file.text)
  return count(parts.join('\n\n'))
}

async function readText(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const charset = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8'
  try {
    return new TextDecoder(charset, {fatal:true}).decode(bytes)
  } catch {
    throw new Error('请将文本另存为 UTF-8 后重试。')
  }
}

export async function addAttachments(description: string, current: RequirementFile[], files: File[],
  extract: (file: File, kind: string) => Promise<string>) {
  if (current.length + files.length > 8) throw new Error('最多上传 8 个需求文件。')
  const next = [...current]
  for (const file of files) {
    const name = file.name.trim()
    const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
    try {
      if (!name || name.length > 255 || /[/\\]/.test(name) || Array.from(name).some(c => c.charCodeAt(0) < 32))
        throw new Error('文件名无效，请重命名。')
      if (next.some(f => f.name.toLowerCase() === name.toLowerCase())) throw new Error('已有同名附件，请先移除或重命名。')
      if (!file.size) throw new Error('文件为空。')
      if (file.size > 8 * 1024 * 1024) throw new Error('文件超过 8 MB。')
      const plain = TEXT_FILES.split(',').includes(ext)
      if (!plain && !DOCUMENTS.split(',').includes(ext)) throw new Error('支持 MD、TXT、CSV、DOCX、XLSX 和文字版 PDF。')
      const raw = plain ? await readText(file) : await extract(file, ext.slice(1))
      const text = raw.replace(/\r\n?/g, '\n').trim()
      if (!text || text.includes('\0')) throw new Error('没有可用的文本内容。')
      next.push({ name, text })
      if (requirementLength(description, next) > MAX_CHARS) throw new Error('与描述合计超过 64,000 字，请精简后重试。')
    } catch (err) {
      throw new Error(name + ' · ' + (err as Error).message)
    }
  }
  return next
}
