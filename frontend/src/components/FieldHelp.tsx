import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { LuCircleHelp } from 'react-icons/lu'
import useAnchoredMenu from '../hooks/useAnchoredMenu'
import useExitPresence from '../hooks/useExitPresence'

/** Short descriptions only. Keep errors, costs and consequences visible. */
export default function FieldHelp({ label, text }: { label: string; text: string }) {
  const id = useId()
  const { t } = useTranslation()
  const [mode, setMode] = useState<'closed' | 'preview' | 'pinned'>('closed')
  const open = mode !== 'closed'
  const mounted = useExitPresence(open)
  const { triggerRef, panelRef, style } = useAnchoredMenu(mounted, { align: 'left' })
  const timer = useRef<number | undefined>(undefined)
  const cancel = () => window.clearTimeout(timer.current)
  const leave = () => {
    cancel()
    timer.current = window.setTimeout(() => setMode((m) => (m === 'preview' ? 'closed' : m)), 150)
  }
  const preview = () => {
    cancel()
    setMode((m) => (m === 'closed' ? 'preview' : m))
  }

  useEffect(() => {
    if (!open) return
    const dismiss = (e: PointerEvent) => {
      if (
        !triggerRef.current?.contains(e.target as Node) &&
        !panelRef.current?.contains(e.target as Node)
      )
        setMode('closed')
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setMode('closed')
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      cancel()
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open, panelRef, triggerRef])

  return (
    <>
      <button
        type="button"
        data-help=""
        ref={triggerRef}
        aria-label={t('common.helpFor', { label })}
        aria-description={text}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onFocus={preview}
        onBlur={() => setMode('closed')}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') preview()
        }}
        onPointerLeave={leave}
        onClick={(e) => {
          e.stopPropagation()
          cancel()
          setMode((m) => (m === 'pinned' ? 'closed' : 'pinned'))
        }}
        style={{
          display: 'inline-grid',
          placeItems: 'center',
          width: 28,
          height: 28,
          padding: 0,
          border: 0,
          background: 'none',
          color: 'var(--text-muted)',
          cursor: 'help',
          flexShrink: 0,
        }}
      >
        <LuCircleHelp size={15} aria-hidden="true" />
      </button>
      {mounted &&
        createPortal(
          <div
            ref={panelRef}
            role="tooltip"
            id={id}
            inert={!open}
            className="grimoire-popover"
            onPointerEnter={cancel}
            onPointerLeave={leave}
            style={{
              ...style,
              width: 'min(300px, 100vw - 16px)',
              zIndex: 2100,
              padding: '9px 12px',
              fontSize: 13,
              lineHeight: 1.55,
              overflowWrap: 'anywhere',
              color: 'var(--text)',
              background: 'var(--bg-card)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              boxShadow: '0 6px 20px var(--shadow)',
            }}
          >
            {text}
          </div>,
          document.body
        )}
    </>
  )
}
