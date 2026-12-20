import { useRef, useState } from 'react'
import { Download, Plus, Upload, X } from 'lucide-react'
import { DtsRichTextEditor } from './DtsRichTextEditor'
import {
  BODY_FIELDS, bodyIds, builtInPreset, isRichBody, presetStorageKey, readPreset,
  type DtsPreset,
} from './presets'

function download(preset: DtsPreset) {
  const blob = new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = preset.name + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function DtsTemplatePicker({ nodeCode, presets, disabled, onSave, onApply }: {
  nodeCode: string
  presets: DtsPreset[] | null
  disabled: boolean
  onSave: (items: DtsPreset[]) => void
  onApply: (item: DtsPreset) => void
}) {
  const [editing, setEditing] = useState<DtsPreset | null>(null)
  const [index, setIndex] = useState(-1)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState(false)
  const [reading, setReading] = useState(false)
  const [changed, setChanged] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const items = presets ?? []

  function edit(i: number) {
    setIndex(i)
    setEditing(items[i] ?? { name: '', nodeCode, values: {} })
    setError('')
    setRemoving(false)
    setChanged(false)
  }

  function discardChanges() {
    return !changed || window.confirm('放弃当前模板中尚未保存的修改？')
  }

  async function importFile(file: File) {
    setReading(true)
    try {
      if (file.size > 512 * 1024) throw new Error('请选择 512 KB 以内的模板。')
      const item = readPreset(JSON.parse(await file.text()), nodeCode, file.name.replace(/\.json$/i, ''))
      edit(-1)
      setEditing(item)
      setChanged(true)
    } catch (err) {
      setError(err instanceof SyntaxError ? '模板文件不是有效的 JSON。' : String(err instanceof Error ? err.message : err))
    } finally {
      setReading(false)
    }
  }

  function save(remove: boolean) {
    if (!editing) return
    try {
      const next = items.slice()
      if (remove) next.splice(index, 1)
      else {
        const item = readPreset(editing, nodeCode)
        if (items.some((p, i) => i !== index && p.name === item.name)) throw new Error('已有同名模板，请修改名称。')
        if (new Blob([JSON.stringify(item, null, 2)]).size > 512 * 1024) throw new Error('模板超过 512 KB，请精简内容。')
        next[index < 0 ? next.length : index] = item
      }
      try {
        localStorage.setItem(presetStorageKey(nodeCode), JSON.stringify(next))
      } catch {
        throw new Error('浏览器无法写入本地模板，请检查存储权限或剩余空间。')
      }
      onSave(next)
      setEditing(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '模板保存失败。')
    }
  }

  return <div className="dts-template-picker">
    <select className="dts-select" aria-label="选择走单模板" value="" disabled={disabled}
      onChange={e => {
        const key = e.target.value
        if (key === 'manage') edit(-1)
        else if (key) onApply(key === 'builtin' ? builtInPreset : items[Number(key)])
      }}>
      <option value="" disabled>选择模板 · 仅填空项</option>
      {items.length > 0 && <optgroup label="本地模板">
        {items.map((item, i) => <option key={item.name} value={i}>{item.name}</option>)}
      </optgroup>}
      {nodeCode === builtInPreset.nodeCode && <option value="builtin">内置 · {builtInPreset.name}</option>}
      <option value="manage">新建或导入模板…</option>
    </select>
    <button type="button" className="dts-op-btn" disabled={disabled} onClick={() => edit(-1)}>管理模板</button>
    {presets === null && <span className="dts-field-err">无法读取本地模板，已暂停写入。</span>}
    {editing && <div className="dts-modal-backdrop">
      <div className="dts-modal" role="dialog" aria-modal="true" aria-label="本地走单模板">
        <div className="dts-modal-head">
          <strong>本地走单模板 · {nodeCode}</strong>
          <button type="button" className="work-icon" aria-label="关闭模板管理" onClick={() => { if (discardChanges()) setEditing(null) }}><X size={17}/></button>
        </div>
        <div className="dts-modal-body">
          <div className="dts-template-picker">
            <select aria-label="编辑本地模板" className="dts-select" value={index} disabled={reading}
              onChange={e => { if (discardChanges()) edit(Number(e.target.value)) }}>
              <option value={-1}>新建模板</option>
              {items.map((item, i) => <option key={item.name} value={i}>{item.name}</option>)}
            </select>
            {index >= 0 && <button type="button" className="dts-op-btn" onClick={() => { if (discardChanges()) edit(-1) }}><Plus size={14}/>新建</button>}
            <input hidden type="file" accept=".json,application/json" ref={fileRef} onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file && discardChanges()) void importFile(file)
            }}/>
            <button type="button" className="dts-op-btn" disabled={reading} onClick={() => fileRef.current?.click()}><Upload size={14}/>导入 JSON</button>
            {index >= 0 && <button type="button" className="dts-op-btn" onClick={() => download(items[index])}><Download size={14}/>导出已保存版本</button>}
          </div>
          <p className="dts-field-help">从 DTS 网页分栏粘贴质量部空白模板，或导入模板文件。请移除实际结论、人员和 MR。仅保存在当前浏览器，图片和附件不会带入。</p>
          <label className="dts-field">模板名称
            <input className="dts-input" maxLength={80} placeholder="建议包含适用范围和版本" value={editing.name}
              onChange={e => { setChanged(true); setEditing({ ...editing, name: e.target.value }) }}/>
          </label>
          {bodyIds.map(id => {
            const change = (value: string) => {
              setChanged(true)
              setEditing({ ...editing, values: { ...editing.values, [id]: value } })
            }
            const value = editing.values[id] || ''
            return <div className="dts-field" key={id}>
              <span className="dts-field-label">{BODY_FIELDS[id]}</span>
              {isRichBody(id)
                ? <DtsRichTextEditor dtsNo="" templateMode value={value} onChange={change} placeholder="粘贴富文本，可留空"/>
                : <textarea aria-label={BODY_FIELDS[id]} className="dts-textarea" placeholder="粘贴文本，可留空"
                    value={value} onChange={e => change(e.target.value)}/>}
            </div>
          })}
        </div>
        <div className="dts-modal-foot">
          {error && <span className="dts-field-err" role="alert">{error}</span>}
          {index >= 0 && <button type="button" className="dts-copy-btn" disabled={reading}
            onClick={() => removing ? save(true) : setRemoving(true)}>{removing ? '确定删除此模板？' : '删除模板'}</button>}
          <button type="button" className="dts-op-btn" onClick={() => { if (discardChanges()) setEditing(null) }}>取消</button>
          <button type="button" className="dts-op-btn primary" disabled={reading || presets === null} onClick={() => save(false)}>保存到本地</button>
        </div>
      </div>
    </div>}
  </div>
}
