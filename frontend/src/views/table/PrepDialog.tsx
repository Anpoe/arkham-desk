import { createPortal } from 'react-dom'
import type { ReactNode, RefObject } from 'react'
import CharacterDialog from '../../components/characters/CharacterDialog'
export default function PrepDialog({
  title,
  close,
  children,
  width = 980,
  initialFocusRef,
}: {
  title: string
  close: () => void
  children: ReactNode | ((close: () => void) => ReactNode)
  width?: number
  initialFocusRef?: RefObject<HTMLElement | null>
}) {
  return createPortal(
    <CharacterDialog title={title} onClose={close} maxWidth={width} initialFocusRef={initialFocusRef}>
      {(dismiss) => (
        <div className="prep prep-modal fade-in">
          {typeof children === 'function' ? children(dismiss) : children}
        </div>
      )}
    </CharacterDialog>,
    document.body
  )
}
