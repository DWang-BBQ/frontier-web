import { Check, ChevronDown, RefreshCw, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { filterDtsOptions } from './dependency'
import type { DtsFieldOption } from './types'

interface Props {
  value: string
  options: DtsFieldOption[]
  disabled?: boolean
  loading?: boolean
  error?: string
  placeholder?: string
  ariaLabel?: string
  onChange: (value: string) => void
  onRetry?: () => void
}

export function DtsSearchableSelect({
  value,
  options,
  disabled = false,
  loading = false,
  error = '',
  placeholder = '请选择…',
  ariaLabel,
  onChange,
  onRetry,
}: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const selected = options.find(option => option.key === value)
  const filtered = useMemo(() => filterDtsOptions(options, query), [options, query])

  useEffect(() => {
    if (!open) return
    const onClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open])

  const safeActiveIndex = Math.min(Math.max(activeIndex, 0), Math.max(filtered.length - 1, 0))

  function choose(option: DtsFieldOption) {
    if (disabled || loading || error) return
    onChange(option.key)
    setOpen(false)
    setQuery('')
    setActiveIndex(0)
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if (disabled || event.nativeEvent.isComposing) return
    if (event.target instanceof HTMLButtonElement && !event.target.classList.contains('dts-search-select-trigger')) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      setActiveIndex(Math.min(safeActiveIndex + 1, filtered.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (open) setActiveIndex(current => Math.max(current - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (open && filtered[safeActiveIndex]) choose(filtered[safeActiveIndex])
      else if (!open) setOpen(true)
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div className="dts-search-select" data-open={open} ref={rootRef} onKeyDown={handleKeyDown}>
      <button
        type="button"
        className="dts-search-select-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={selected?.label || value || placeholder}
        onClick={() => {
          setOpen(current => !current)
          setQuery('')
          setActiveIndex(0)
        }}
      >
        <span>{selected?.label || value || placeholder}</span>
        <ChevronDown size={15}/>
      </button>
      {value && !disabled && (
        <button
          type="button"
          className="dts-search-select-clear"
          aria-label="清空选择"
          onClick={() => {
            onChange('')
            setOpen(false)
            setQuery('')
            setActiveIndex(0)
          }}
        >
          <X size={13}/>
        </button>
      )}

      {open && !disabled && (
        <div className="dts-search-select-popover">
          <label className="dts-search-select-search">
            <Search size={13}/>
            <input
              type="search"
              autoFocus={open}
              value={query}
              placeholder="搜索选项…"
              onChange={event => {
                setQuery(event.target.value)
                setActiveIndex(0)
              }}
            />
          </label>
          <div className="dts-search-select-list" role="listbox" aria-label={ariaLabel || '选项列表'}>
            {loading && <div className="dts-search-select-status">正在获取选项…</div>}
            {!loading && error && (
              <div className="dts-search-select-status dts-search-select-error">
                <span>{error}</span>
                {onRetry && (
                  <button type="button" onClick={onRetry}>
                    <RefreshCw size={12}/>重试
                  </button>
                )}
              </div>
            )}
            {!loading && !error && !filtered.length && <div className="dts-search-select-status">没有匹配选项</div>}
            {!loading && !error && filtered.map((option, index) => (
              <button
                key={option.key}
                type="button"
                role="option"
                aria-selected={option.key === value}
                data-active={index === safeActiveIndex}
                title={option.label}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option)}
              >
                <span>{option.label}</span>
                {option.key === value && <Check size={14}/>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
