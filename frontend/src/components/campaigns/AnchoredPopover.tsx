import { useEffect, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import useAnchoredMenu from '../../hooks/useAnchoredMenu'
import useDialogFocus from '../../hooks/useDialogFocus'

/**
 * A panel anchored below a trigger element, portalled to `document.body`.
 *
 * Follows CampaignActionsMenu's shape: `useAnchoredMenu` keeps it on screen and
 * recomputes on scroll/resize so an ancestor with `overflow` can't clip it, plus
 * click-outside and Escape to dismiss. Used for the invite and guest panels, which float over
 * the member roster rather than pushing it down inside the fixed-height card.
 *
 * `anchorRef` is the element to align under; `onClose` fires on outside click,
 * Escape, or a viewport change large enough that the anchor is gone.
 */
export interface AnchoredPopoverProps {
  anchorRef: RefObject<HTMLElement | null>
  onClose?: () => void
  width?: number
  closing?: boolean
  className?: string
  maxHeight?: number
  /** The popover's name, announced when focus lands in it ("Invite, dialog"). */
  label?: string
  children?: ReactNode
}

export default function AnchoredPopover({
  anchorRef,
  onClose,
  width = 320,
  closing,
  className,
  maxHeight,
  label,
  children,
}: AnchoredPopoverProps) {
  // The trigger is rendered by the caller, so the hook measures against the ref
  // it passes in rather than one of its own.
  const { panelRef, style, place } = useAnchoredMenu(true, { width, gap: 6, anchorRef, maxHeight })
  // The picker loads asynchronously and can grow again when optional fields expand.
  useEffect(() => {
    const panel = panelRef.current
    if (!panel || closing || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [panelRef, place, closing])
  // Portaled to the end of <body>, so without this a keyboard user who opens it
  // can't reach it: focus moves in, Tab stays inside, Esc closes, and focus goes
  // back to the button that opened it.
  useDialogFocus(panelRef, { onClose })
  // The initial measurement hides the panel, so the first focus can fail.
  useEffect(() => {
    if (!className || closing || style.visibility !== 'visible') return
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current
      if (panel && !panel.contains(document.activeElement)) {
        panel
          .querySelector<HTMLElement>('button:not(:disabled),input:not(:disabled)')
          ?.focus({ preventScroll: true })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [style.visibility, closing, className, panelRef])

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (closing) return
      const target = e.target as Node
      if (anchorRef?.current?.contains(target) || panelRef.current?.contains(target)) return
      onClose?.()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || closing) return
      if (className) e.stopPropagation()
      onClose?.()
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey, !!className)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey, !!className)
    }
  }, [onClose, anchorRef, panelRef, closing, className])

  return createPortal(
    <div
      ref={panelRef}
      className={className}
      aria-hidden={closing}
      data-closing={closing || undefined}
      inert={closing}
      role="dialog"
      aria-label={label}
      style={{
        ...style,
        zIndex: 2000,
        maxWidth: 'calc(100vw - 16px)',
        padding: '10px 14px 14px',
        borderRadius: 10,
        background: 'var(--bg-panel)',
        border: '1px solid var(--border)',
        boxShadow: '0 6px 20px var(--shadow)',
      }}
    >
      {children}
    </div>,
    document.body
  )
}
