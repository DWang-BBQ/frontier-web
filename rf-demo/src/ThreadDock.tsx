import { type RefObject } from 'react'
import { ListChecks, MessageCircle, PenLine } from 'lucide-react'
import { Composer } from './Composer'

interface Props<Mode extends string> {
  modes: Record<Mode, string>
  mode: Mode
  modeLabel: string
  onMode: (mode: Mode) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  value: string
  onChange: (value: string) => void
  onSubmit: (text: string) => void
  label: string
  placeholder: string
  snippets: string[]
  maxLength: number
  busy: boolean
  invalid?: boolean
  hint: string
}

export function ThreadDock<Mode extends string>({
  mode, modes, modeLabel, onMode, inputRef, value, onChange, onSubmit, label,
  placeholder, snippets, maxLength, busy, invalid, hint,
}: Props<Mode>) {
  return <footer className="rf-thread-dock">
    <Composer mode="scoped" value={value} onChange={onChange} onSubmit={onSubmit}
      placeholder={placeholder} scope={{ inputRef, label, snippets, maxLength, busy, invalid }}/>
    <div className="rf-thread-settings">
      <div role="group" aria-label={modeLabel} className="rf-thread-modes">
        {(Object.keys(modes) as Mode[]).map(key => {
          const Icon = key === 'ask' ? MessageCircle : key === 'plan' ? ListChecks : PenLine
          return <button key={key} type="button" disabled={busy} aria-pressed={mode === key} onClick={() => {
            onMode(key)
            inputRef.current?.focus({ preventScroll: true })
          }}><Icon size={14}/>{modes[key]}</button>
        })}
      </div>
      <span role="status" data-invalid={invalid || undefined}>{hint}</span>
    </div>
  </footer>
}
