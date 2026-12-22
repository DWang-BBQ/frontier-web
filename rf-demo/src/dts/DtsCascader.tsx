import { DtsSearchableSelect } from './DtsSearchableSelect'
import type { EvaluatedField } from './engine'
import type { DtsCascadeItem, DtsFieldOption } from './types'

interface Props {
  field: EvaluatedField
  value: unknown
  disabled: boolean
  levelOptions: Record<string, DtsFieldOption[]>
  levelLoading: Record<string, boolean>
  levelErrors: Record<string, string>
  levelDisabled: Record<string, boolean>
  onChange: (next: DtsCascadeItem[]) => void
  onRetry: (levelKey: string) => void
}

export function DtsCascader({
  field,
  value,
  disabled,
  levelOptions,
  levelLoading,
  levelErrors,
  levelDisabled,
  onChange,
  onRetry,
}: Props) {
  const keys = field.cascadeKeys ?? []
  const labels = field.cascadeLabels ?? keys
  const current: DtsCascadeItem[] = Array.isArray(value) ? value as DtsCascadeItem[] : []

  function optionsAtLevel(level: number): DtsFieldOption[] {
    const dynamic = levelOptions[keys[level]]
    if (dynamic?.length) return dynamic
    let list = field.options ?? []
    for (let index = 0; index < level; index++) {
      const selected = current[index]?.value
      list = list.find(option => option.key === selected)?.children ?? []
    }
    return list
  }

  function handleSelect(level: number, nextKey: string) {
    const nextItems: DtsCascadeItem[] = []
    for (let index = 0; index < keys.length; index++) {
      if (index < level) {
        nextItems.push(current[index] ?? { key: keys[index], value: null })
      } else if (index === level) {
        const option = optionsAtLevel(level).find(candidate => candidate.key === nextKey)
        nextItems.push({ key: keys[index], value: nextKey || null, label: option?.label })
      } else {
        nextItems.push({ key: keys[index], value: null })
      }
    }
    onChange(nextItems)
  }

  const path = current
    .map((item, index) => {
      if (!item.value) return ''
      return optionsAtLevel(index).find(option => option.key === item.value)?.label ?? item.label ?? item.value
    })
    .filter(Boolean)

  return (
    <div className="dts-cascader">
      <div className="dts-cascade-grid">
        {keys.map((keyName, index) => {
          const options = optionsAtLevel(index)
          const parentMissing = index > 0 && !current[index - 1]?.value
          const loading = Boolean(levelLoading[keyName])
          const error = levelErrors[keyName]
          return (
            <div key={keyName} className="dts-cascade-level">
              <small title={keyName}>{labels[index] || keyName}</small>
              <DtsSearchableSelect
                value={current[index]?.value ?? ''}
                options={options}
                disabled={disabled || Boolean(levelDisabled[keyName]) || parentMissing || (!options.length && !loading && !error)}
                loading={loading}
                error={error}
                placeholder={parentMissing ? '请先选择上一级' : loading ? '正在获取…' : '请选择…'}
                ariaLabel={`${field.label} ${labels[index] || keyName}`}
                onChange={nextKey => handleSelect(index, nextKey)}
                onRetry={error ? () => onRetry(keyName) : undefined}
              />
            </div>
          )
        })}
      </div>
      {path.length > 1 && <div className="dts-cascader-path" title={path.join(' › ')}>{path.join(' › ')}</div>}
    </div>
  )
}
