import { ArrowUp, LoaderCircle } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import './composer.css'

export function ComposerFrame({ children, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} className="rf-composer">{children}</div>
}

interface SubmitProps {
  action: string
  disabled?: boolean
  busy?: boolean
  hint?: string
  describedBy?: string
  onSend?: () => void
}

export function ComposerSubmit({ action, busy, disabled, hint, describedBy, onSend }: SubmitProps) {
  return <button className={onSend ? 'rf-disk rf-send' : 'rf-launch-action'}
    type={onSend ? 'button' : 'submit'} disabled={busy || disabled}
    onClick={onSend} aria-label={action} title={hint || action} aria-describedby={describedBy}>
    {!onSend && <span>{action}</span>}
    <span className="rf-arrow">
      {busy ? <LoaderCircle className="rf-wait" size={18}/> : <ArrowUp size={22} strokeWidth={1.75}/>}
    </span>
  </button>
}

interface LaunchProps extends Omit<SubmitProps, 'onSend'> {
  children: ReactNode
  icon: ReactNode
  upload?: { label: string; hint: string; disabled: boolean; pick: () => void }
}

export function LaunchComposer({ children, icon, upload, ...submit }: LaunchProps) {
  return <ComposerFrame>
    {upload
      ? <button className="rf-disk" type="button" aria-label={upload.label} disabled={upload.disabled}
          title={upload.hint} onClick={upload.pick}>{icon}</button>
      : <span className="rf-disk" aria-hidden="true">{icon}</span>}
    {children}
    <ComposerSubmit {...submit}/>
  </ComposerFrame>
}
