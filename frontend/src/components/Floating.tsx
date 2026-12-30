import { createPortal } from 'react-dom'
import { useState, useEffect, useRef, useEffectEvent } from 'react'
import { LuX } from 'react-icons/lu'
import './floating.css'

export default function Floating({
  text,
  detail,
  busy,
  cancel,
  error,
  retry,
  retryLabel = '分段重试',
  polite,
  suppressed,
  onDismiss,
}: {
  text: string
  detail?: React.ReactNode
  busy?: boolean
  cancel?: () => void
  error?: boolean
  polite?: boolean
  /** Keep the original dismissal timer while a higher-priority notice is visible. */
  suppressed?: boolean
  retry?: () => void
  retryLabel?: string
  onDismiss?: () => void
}) {
  const [host, setHost] = useState<HTMLElement | null>(null)
  useEffect(() => {
    let root = document.getElementById('floating-notices')
    if (!root) {
      root = document.createElement('div')
      root.id = 'floating-notices'
      document.body.appendChild(root)
    }
    setHost(root)
  }, [])
  const [hidden, setHidden] = useState(false)
  const [closing, setClosing] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)

  function dismiss() {
    if (closing) return
    setClosing(true)
    window.clearTimeout(closeTimer.current)
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      setHidden(true)
      setClosing(false)
      onDismiss?.()
      return
    }
    closeTimer.current = window.setTimeout(() => {
      setHidden(true)
      setClosing(false)
      onDismiss?.()
    }, 180)
  }

  const autoDismiss = useEffectEvent(dismiss)
  useEffect(() => {
    window.clearTimeout(closeTimer.current)
    setClosing(false)
    setHidden(false)
    if (!text || busy || error) return
    const timer = window.setTimeout(() => autoDismiss(), 4500)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(closeTimer.current)
    }
  }, [text, busy, error])

  if (!text || hidden || suppressed || !host) return null
  return createPortal(
    <div
      className={'table-float fade-in' + (closing ? ' is-closing' : '')}
      role={error && !polite ? 'alert' : 'status'}
    >
      {busy && <span className="table-spin" aria-hidden="true" />}
      <span>
        {text}
        {detail}
      </span>
      {retry && <button onClick={retry}>{retryLabel}</button>}
      {cancel ? (
        <button onClick={cancel}>取消</button>
      ) : (
        !busy && (
          <button aria-label="关闭提示" onClick={dismiss}>
            <LuX aria-hidden="true" />
          </button>
        )
      )}
    </div>,
    host
  )
}
