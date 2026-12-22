import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import useDialogFocus from '../../hooks/useDialogFocus'

export default function ResourceDrawer({
  children,
  close,
}: {
  children: ReactNode
  close: () => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [closing, setClosing] = useState(false)
  const dismiss = () => setClosing(true)
  useDialogFocus(ref, { onClose: dismiss })
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(
      close,
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160
    )
    return () => clearTimeout(timer)
  }, [closing, close])
  return createPortal(
    <div
      className={'resource-drawer grimoire-dialog-scrim' + (closing ? ' is-closing' : '')}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss()
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={t('resourceBrowser.tree')}
        onClick={(e) => {
          if ((e.target as Element).closest('a,button[data-close]')) dismiss()
        }}
      >
        {children}
      </div>
    </div>,
    document.body
  )
}
