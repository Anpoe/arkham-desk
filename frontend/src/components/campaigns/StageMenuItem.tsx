import {
  createContext,
  useContext,
  cloneElement,
  type ReactElement,
  type HTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'

export type StageMenu = { panel: HTMLDivElement; close: () => void }
export const StageMenuContext = createContext<StageMenu | null | undefined>(undefined)

// Only the trigger travels into the menu. Dialogs and pending work stay mounted
// with the campaign when the popover closes.
export function StageMenuItem({
  children,
  inline,
}: {
  children: ReactElement<HTMLAttributes<HTMLElement>>
  inline?: boolean
}) {
  const menu = useContext(StageMenuContext)
  if (inline || menu === undefined) return children
  if (!menu) return null
  return createPortal(
    cloneElement(children, {
      role: 'menuitem',
      className: undefined,
      style: undefined,
      onClick(event) {
        event.stopPropagation()
        children.props.onClick?.(event)
        menu.close()
      },
    }),
    menu.panel
  )
}
