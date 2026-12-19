import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import CharacterDialog from '../../components/characters/CharacterDialog'
export default function PrepDialog({
  title,
  close,
  children,
  width = 980,
}: {
  title: string
  close: () => void
  children: ReactNode | ((close: () => void) => ReactNode)
  width?: number
}) {
  return createPortal(
    <CharacterDialog title={title} onClose={close} maxWidth={width}>
      {(dismiss) => (
        <div className="prep prep-modal fade-in">
          {typeof children === 'function' ? children(dismiss) : children}
        </div>
      )}
    </CharacterDialog>,
    document.body
  )
}
