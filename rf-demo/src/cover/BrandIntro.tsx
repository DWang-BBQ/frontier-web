import { useEffect, useState } from 'react'
import './intro.css'

// Lives in the persistent app shell, so navigating back to Home never replays it.
export function BrandIntro() {
  const [visible, setVisible] = useState(() =>
    (!location.hash || location.hash === '#home') &&
    !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches
  )

  useEffect(() => {
    if (!visible) return
    const events = new AbortController()
    const dismiss = () => setVisible(false)
    const options = { signal:events.signal, passive:true }
    for (const event of ['keydown', 'focusin', 'wheel', 'hashchange', 'pagehide']) {
      window.addEventListener(event, dismiss, options)
    }
    document.addEventListener('visibilitychange', dismiss, options)
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', dismiss, options)
    return () => events.abort()
  }, [visible])

  if (!visible) return null
  return <div className="brand-intro" aria-hidden="true"
    onPointerDown={()=>setVisible(false)}
    onAnimationEnd={event=>{if(event.target===event.currentTarget) setVisible(false)}}>
    <div className="brand-lockup">
      <svg viewBox="0 3 36 30" fill="currentColor" aria-hidden="true">
        <path d="M3 30 14 6h6L9 30Z"/>
        <path d="M13 30 24 6h6L19 30Z"/>
        <path d="M23 25h10v5H23z" fill="var(--ember)"/>
      </svg>
      <span>Frontier</span>
    </div>
  </div>
}
