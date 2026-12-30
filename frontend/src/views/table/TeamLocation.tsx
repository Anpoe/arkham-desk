import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import useAnchoredMenu from '../../hooks/useAnchoredMenu'
import useExitPresence from '../../hooks/useExitPresence'
import { LuMapPin } from 'react-icons/lu'

export default function TeamLocation({ place }: { place: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const mounted = useExitPresence(open)
  const { triggerRef, panelRef, style } = useAnchoredMenu(mounted, { align: 'left' })
  useEffect(() => {
    if (!open) return
    function dismiss(e: PointerEvent) {
      if (
        !triggerRef.current?.contains(e.target as Node) &&
        !panelRef.current?.contains(e.target as Node)
      )
        setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open, panelRef, triggerRef])
  return (
    <>
      <button
        type="button"
        className="team-location"
        ref={triggerRef}
        aria-label={'当前位置 · ' + place}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
      >
        <LuMapPin aria-hidden="true" size={14} />
        <span>{place}</span>
      </button>
      {mounted &&
        createPortal(
          <div
            ref={panelRef}
            style={style}
            id={id}
            role="tooltip"
            inert={!open}
            className="grimoire-popover team-location-tip"
          >
            {place}
          </div>,
          document.body
        )}
    </>
  )
}
