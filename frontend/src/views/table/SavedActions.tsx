import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { LuEllipsis } from 'react-icons/lu'
import useAnchoredMenu from '../../hooks/useAnchoredMenu'
import useMenuKeyboard from '../../hooks/useMenuKeyboard'
import useExitPresence from '../../hooks/useExitPresence'

type Action = { label: string; icon: ReactNode; run: () => void; danger?: boolean }

export default function SavedActions({ name, items }: { name: string; items: Action[] }) {
  const [open, setOpen] = useState(false)
  const mounted = useExitPresence(open)
  const { triggerRef, panelRef, style } = useAnchoredMenu<HTMLButtonElement, HTMLDivElement>(open, {
    width: 202,
    gap: 5,
    align: 'right',
  })
  useMenuKeyboard(open, panelRef, triggerRef, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      const target = e.target as Node
      if (!triggerRef.current?.contains(target) && !panelRef.current?.contains(target))
        setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open, panelRef, triggerRef])
  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className="saved-more"
        title="管理"
        aria-label={'管理：' + name}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <LuEllipsis />
      </button>
      {mounted &&
        createPortal(
          <div
            className="prep module-actions saved-actions"
            role="menu"
            aria-label={name}
            ref={panelRef}
            style={style}
            inert={!open}
          >
            {items.map((action) => (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={action.danger ? 'danger' : undefined}
                onClick={() => {
                  setOpen(false)
                  triggerRef.current?.focus({ preventScroll: true })
                  action.run()
                }}
              >
                {action.icon}
                {action.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}
