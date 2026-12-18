import { useState, type ChangeEvent } from 'react'
import { Upload, X } from 'lucide-react'
import { FREQ_UNIT_SCALE, type FreqUnit } from './types'

interface ImportModalProps {
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}

export function ImportModal({ onClose, onSubmit }: ImportModalProps) {
  const [format, setFormat] = useState<'json' | 'csv' | 'ba'>('csv')
  const [name, setName] = useState('')
  const [content, setContent] = useState('')
  const [fsValue, setFsValue] = useState('')
  const [fsUnit, setFsUnit] = useState<FreqUnit>('MHz')
  const [bReal, setBReal] = useState('0, 0, 1')
  const [bImag, setBImag] = useState('')
  const [aReal, setAReal] = useState('1')
  const [aImag, setAImag] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!name) setName(file.name.replace(/\.(json|csv|txt)$/i, ''))
    if (file.name.toLowerCase().endsWith('.json')) setFormat('json')
    else if (file.name.toLowerCase().endsWith('.csv')) setFormat('csv')
    const reader = new FileReader()
    reader.onload = () => {
      setContent(String(reader.result || ''))
      setError('')
    }
    reader.readAsText(file)
  }

  function parseList(raw: string): number[] | undefined {
    const trimmed = raw.trim()
    if (!trimmed) return undefined
    const vals = trimmed.split(/[\s,;]+/).filter(Boolean).map(Number)
    if (vals.some(v => !Number.isFinite(v))) throw new Error('系数列表包含非法或非有限数字。')
    return vals
  }

  async function submit() {
    setError('')
    setBusy(true)
    try {
      const payload: Record<string, unknown> = { format }
      if (name.trim()) payload.name = name.trim()
      if (fsValue.trim()) payload.fs_hz = Number(fsValue) * FREQ_UNIT_SCALE[fsUnit]

      if (format === 'json' || format === 'csv') {
        if (!content.trim()) throw new Error('请粘贴或上传系数文件内容。')
        payload.content = content
      } else {
        const br = parseList(bReal)
        if (!br || br.length === 0) throw new Error('请填写分子系数 b_real。')
        payload.b_real = br
        const bi = parseList(bImag)
        if (bi) payload.b_imag = bi
        const ar = parseList(aReal)
        if (ar) payload.a_real = ar
        const ai = parseList(aImag)
        if (ai) payload.a_imag = ai
      }
      await onSubmit(payload)
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="wb-overlay" onClick={onClose}>
      <section className="wb-modal fv-import-modal" role="dialog" aria-label="导入滤波器系数" onClick={e => e.stopPropagation()}>
        <div className="wb-row">
          <h2>导入滤波器系数 / 快照</h2>
          <button type="button" className="wb-icon" aria-label="关闭" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="fv-seg" role="group" aria-label="导入格式">
          {([['csv', 'CSV (FIR / SOS)'], ['json', 'JSON 设计快照'], ['ba', 'BA 传递函数']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={format === k} onClick={() => { setFormat(k); setError('') }}>
              {label}
            </button>
          ))}
        </div>

        <div className="fv-grid-2">
          <div className="fv-field">
            <label htmlFor="fv-imp-name">方案名称（可选）</label>
            <input id="fv-imp-name" value={name} onChange={e => setName(e.target.value)} placeholder="如：导入复极点系统" />
          </div>
          <div className="fv-field">
            <label htmlFor="fv-imp-fs">采样率 Fs（留空则归一化分析）</label>
            <div className="fv-input-unit">
              <input id="fv-imp-fs" type="number" step="any" className="fv-num" value={fsValue} onChange={e => setFsValue(e.target.value)} placeholder="可选" />
              <select value={fsUnit} onChange={e => setFsUnit(e.target.value as FreqUnit)}>
                {(['Hz', 'kHz', 'MHz', 'GHz'] as FreqUnit[]).map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>
        </div>

        {format === 'ba' ? (
          <div className="fv-import-ba">
            <div className="fv-ba-quick">
              <span>快速填入示例：</span>
              <button type="button" onClick={() => { setName('T07 · 2 样点纯延迟'); setBReal('0, 0, 1'); setBImag(''); setAReal('1'); setAImag(''); setFsValue('100') }}>
                2 样点纯延迟
              </button>
              <button type="button" onClick={() => { setName('T07 · 复极点 0.5j 一阶系统'); setBReal('1'); setBImag(''); setAReal('1, 0'); setAImag('0, -0.5'); setFsValue('100') }}>
                复极点 0.5j
              </button>
            </div>
            <div className="fv-field">
              <label>分子实部 b_real（按 z⁻ᵏ 升序，逗号或空格分隔）</label>
              <input className="fv-num" value={bReal} onChange={e => setBReal(e.target.value)} />
            </div>
            <div className="fv-field">
              <label>分子虚部 b_imag（可选，与 b_real 等长）</label>
              <input className="fv-num" value={bImag} onChange={e => setBImag(e.target.value)} placeholder="全零可留空" />
            </div>
            <div className="fv-field">
              <label>分母实部 a_real（默认 1，a[0] 不能为 0）</label>
              <input className="fv-num" value={aReal} onChange={e => setAReal(e.target.value)} />
            </div>
            <div className="fv-field">
              <label>分母虚部 a_imag（可选，与 a_real 等长）</label>
              <input className="fv-num" value={aImag} onChange={e => setAImag(e.target.value)} placeholder="全零可留空" />
            </div>
          </div>
        ) : (
          <div className="fv-field">
            <div className="fv-upload-row">
              <label>粘贴 {format.toUpperCase()} 内容或选择本地文件</label>
              <label className="fv-upload-btn">
                <Upload size={13} />
                选择文件
                <input type="file" accept=".csv,.json,.txt" onChange={handleFile} hidden />
              </label>
            </div>
            <textarea
              rows={7}
              className="fv-num"
              value={content}
              onChange={e => setContent(e.target.value)}
              placeholder={
                format === 'csv'
                  ? '支持 index,real,imag 或 SOS 13 列格式（含 # fs_hz=... 注释头）'
                  : '粘贴由 FVTool 导出的 .fvtool.json 完整快照'
              }
            />
          </div>
        )}

        {error && <div className="fv-error-box" role="alert">{error}</div>}

        <div className="fv-modal-actions">
          <button type="button" className="fv-ghost-btn" onClick={onClose}>取消</button>
          <button type="button" className="fv-cta" disabled={busy} onClick={submit}>
            {busy ? '导入中…' : '导入并分析'}
          </button>
        </div>
      </section>
    </div>
  )
}
