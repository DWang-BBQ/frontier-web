import { useEffect, useEffectEvent, useState } from 'react'
import { fetchDtsReferences } from './evidence'

type Reference = Awaited<ReturnType<typeof fetchDtsReferences>>[number]

export function DtsReferences({ dtsNo, current, disabled, onChange }: {
  dtsNo: string
  current: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const [items, setItems] = useState<Reference[]>([])
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState<{ preview?: Reference }>({})
  const [checking, setChecking] = useState(false)
  // Read the latest editor value after the round trip, including any edits made during it.
  const append = useEffectEvent((item: Reference) => {
    if (!disabled && !current.includes(item.paragraph)) onChange(current + item.paragraph)
  })

  useEffect(() => {
    const reload = () => setQuery({})
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [])

  useEffect(() => {
    let active = true
    const pending = query.preview
    fetchDtsReferences(dtsNo).then(next => {
      if (!active) return
      setItems(next)
      setMessage('')
      if (pending) {
        if (next.some(item => item.id === pending.id && item.text === pending.text)) append(pending)
        else setMessage('自验结果已变化，未追加。请重新核对。')
      }
      setChecking(false)
    }).catch(() => {
      if (!active) return
      setItems([])
      setChecking(false)
      setMessage('暂时无法读取自验结果，可继续编辑报告。')
    })
    return () => { active = false }
  }, [dtsNo, query])

  return <>
    {message && <p className="dts-field-help" role="status">{message}</p>}
    {!items.length && <button className="dts-copy-btn" type="button" disabled={disabled || checking}
      onClick={() => setQuery({})}>刷新同版本自验结果</button>}
    {items.map(item => {
      const inserted = current.includes(item.paragraph)
      return <details key={item.id} className="dts-field-help dts-evidence">
        <summary>引用同版本自验结果 · {item.label}</summary>
        <p>{item.text}</p>
        <p>来自本机报告快照，请核对 MR 最新版本。摘要不能替代截图或测试文档。</p>
        <button className="dts-copy-btn" type="button" disabled={inserted || disabled || checking}
          onClick={() => { setChecking(true); setQuery({preview: item}) }}>
          {inserted ? '已追加' : checking && query.preview === item ? '核对中…' : '追加到报告末尾'}
        </button>
      </details>
    })}
  </>
}
