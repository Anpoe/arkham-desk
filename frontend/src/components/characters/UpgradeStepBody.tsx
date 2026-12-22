import { useState, useEffect, type ReactNode } from 'react'
export default function StepBody({
  expanded,
  children,
}: {
  expanded: boolean
  children: ReactNode
}) {
  const [visible, setVisible] = useState(expanded)
  useEffect(() => {
    if (expanded) {
      setVisible(true)
      return
    }
    if (!visible) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setVisible(false)
      return
    }
    const timer = window.setTimeout(() => setVisible(false), 160)
    return () => window.clearTimeout(timer)
  }, [expanded, visible])
  return expanded || visible ? (
    <div className="upgrade-fold" inert={!expanded}>
      <div>{children}</div>
    </div>
  ) : null
}
