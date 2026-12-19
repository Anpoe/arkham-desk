import { useState } from 'react'
import CharacterDialog from '../../components/characters/CharacterDialog'
import { ghostBtn, goldBtn } from '../../components/characters/characterStyles'

export interface ConfirmOptions {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  checkboxLabel?: string
  checkboxDefault?: boolean
  onConfirm: (checked: boolean) => void
}

export default function TableConfirmDialog({
  options,
  onClose,
}: {
  options: ConfirmOptions | null
  onClose: () => void
}) {
  const [checked, setChecked] = useState(!!options?.checkboxDefault)
  if (!options) return null
  return (
    <CharacterDialog
      title={options.title}
      maxWidth={460}
      onClose={onClose}
      footer={
        <>
          <button type="button" style={ghostBtn} onClick={onClose}>
            {options.cancelLabel ?? '取消'}
          </button>
          <button
            type="button"
            style={
              options.danger
                ? {
                    ...goldBtn,
                    background: 'var(--danger, var(--red))',
                    color: 'var(--on-danger, #fff)',
                  }
                : goldBtn
            }
            onClick={() => {
              const fn = options.onConfirm
              const val = checked
              onClose()
              fn(val)
            }}
          >
            {options.confirmLabel ?? '确认'}
          </button>
        </>
      }
    >
      <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--text)', whiteSpace: 'pre-wrap' }}>
        {options.message}
      </p>
      {options.checkboxLabel && (
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginTop: 14,
            fontSize: 13,
            color: 'var(--text-dim)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            style={{ accentColor: 'var(--gold)' }}
          />
          <span>{options.checkboxLabel}</span>
        </label>
      )}
    </CharacterDialog>
  )
}
