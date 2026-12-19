import type { CSSProperties, MouseEventHandler } from 'react'
import { useTranslation } from 'react-i18next'
import { LuLayoutGrid, LuGrid2X2, LuList } from 'react-icons/lu'

export const MODE_ICON = { card: LuLayoutGrid, compact: LuGrid2X2, list: LuList }

/**
 * Single button that cycles the shared view mode card → compact → list → card.
 * Styled to match the favorites (heart) toggle it sits beside.
 */
export interface ViewModeToggleProps {
  mode: string
  onCycle: MouseEventHandler<HTMLButtonElement>
  style?: CSSProperties
}

export default function ViewModeToggle({ mode, onCycle, style }: ViewModeToggleProps) {
  const { t } = useTranslation()
  const Icon = MODE_ICON[mode as keyof typeof MODE_ICON] || LuLayoutGrid
  return (
    <button
      type="button"
      className="grimoire-toolbar-btn"
      onClick={onCycle}
      title={t('library.viewMode.toggle')}
      aria-label={t('library.viewMode.toggleWithMode', { mode: t(`library.viewMode.${mode}`) })}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 34,
        minWidth: 34,
        padding: '6px 10px',
        borderRadius: 6,
        border: '1px solid var(--border)',
        background: 'var(--bg-card)',
        color: 'var(--text-muted)',
        fontSize: 13,
        cursor: 'pointer',
        transition: 'background-color 0.15s ease-out, color 0.15s ease-out',
        whiteSpace: 'nowrap',
        boxSizing: 'border-box',
        ...style,
      }}
    >
      <Icon size={16} aria-hidden="true" />
    </button>
  )
}
