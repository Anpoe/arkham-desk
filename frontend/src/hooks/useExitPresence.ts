import { useLayoutEffect, useState } from 'react'

// Keep only the visual exit alive. Callers immediately drop keyboard handlers,
// mark the surface inert and return focus. Mirrors the 150ms CSS transition.
export default function useExitPresence(open: boolean) {
  const [retained, retain] = useState(false)
  useLayoutEffect(() => {
    if (open) {
      retain(!!window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches)
      return
    }
    if (!retained) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      retain(false)
      return
    }
    const timer = window.setTimeout(() => retain(false), 160)
    return () => window.clearTimeout(timer)
  }, [open, retained])
  return open || retained
}
