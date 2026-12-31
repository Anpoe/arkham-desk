import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { LuX } from 'react-icons/lu'
import useDialogFocus from '../../hooks/useDialogFocus'
import { scrim, modalPanel, modalHeader, modalBody, iconBtn } from './characterStyles'

/**
 * The modal shell the character pages share: a titled panel over a scrim,
 * labelled for assistive technology, with focus kept inside it, Escape and a
 * click outside to close, and focus handed back to the opener afterwards.
 *
 * `children` is the body, which scrolls; `footer` stays pinned below it, the
 * place for a dialog's actions. `tabs` sits between the title and the body.
 */
interface Props {
  title: ReactNode
  description?: ReactNode
  onClose?: () => void
  children?: ReactNode | ((close: () => void) => ReactNode)
  companion?: ReactNode
  footer?: ReactNode
  tabs?: ReactNode
  maxWidth?: number
  initialFocusRef?: RefObject<HTMLElement | null>
}

export default function CharacterDialog({
  title,
  description,
  onClose,
  children,
  companion,
  footer,
  tabs,
  maxWidth = 860,
  initialFocusRef,
}: Props) {
  const { t } = useTranslation()
  const titleId = useId()
  const descriptionId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const [closing, setClosing] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)

  const handleClose = useCallback(() => {
    if (!onClose || closing) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      onClose()
      return
    }
    setClosing(true)
    closeTimer.current = window.setTimeout(() => {
      // A nested view may return to the same dialog, e.g. a card over a relationship map.
      onClose()
      setClosing(false)
    }, 160)
  }, [onClose, closing])

  useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  useDialogFocus(panelRef, { onClose: handleClose, initialFocusRef })

  const content = (
    <>
      <header style={modalHeader}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 id={titleId} style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
            {title}
          </h2>
          {description ? (
            <p
              id={descriptionId}
              style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}
            >
              {description}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label={t('common.close')}
          title={t('common.close')}
          style={iconBtn}
        >
          <LuX size={18} />
        </button>
      </header>
      {tabs}
      <div style={modalBody}>
        {typeof children === 'function' ? children(handleClose) : children}
      </div>
      {footer ? (
        <footer
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            flexWrap: 'wrap',
            gap: 8,
            padding: '12px 20px 16px',
            borderTop: '1px solid var(--border)',
          }}
        >
          {footer}
        </footer>
      ) : null}
    </>
  )
  return (
    <div
      className={'grimoire-dialog-scrim' + (closing ? ' is-closing' : '')}
      style={scrim}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose()
      }}
    >
      <div
        ref={panelRef}
        className={'grimoire-dialog-panel' + (closing ? ' is-closing' : '')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        style={
          companion === undefined
            ? { ...modalPanel, maxWidth }
            : {
                display: 'flex',
                alignItems: 'flex-start',
                width: '100%',
                gap: 12,
                maxWidth,
                minWidth: 0,
              }
        }
      >
        {companion === undefined ? (
          content
        ) : (
          <>
            <div style={{ ...modalPanel, maxWidth, minWidth: 0 }}>{content}</div>
            {companion}
          </>
        )}
      </div>
    </div>
  )
}
