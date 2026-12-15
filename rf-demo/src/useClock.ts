import { useState, useEffect } from 'react'

// Limit time-driven re-renders to the two components displaying progress.
export function useClock(active: boolean) {
  const [time, update] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => update(Date.now()), 500)
    return () => clearInterval(timer)
  }, [active])
  return time
}
