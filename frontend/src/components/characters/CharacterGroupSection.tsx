import { useId, useState, type ReactNode } from 'react'
import { LuChevronDown, LuChevronRight } from 'react-icons/lu'
import { getUserPrefs, saveUserPref } from '../../hooks/useUserPrefs'
import { cardGrid, groupHeading } from './characterStyles'

interface Props {
  prefKey: string
  groupId: string
  heading: string
  count?: number
  children: ReactNode
}

function collapsedIds(key: string): string[] {
  const stored = getUserPrefs()[key]
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []
}

export default function CharacterGroupSection({
  prefKey,
  groupId,
  heading,
  count,
  children,
}: Props) {
  const listId = useId()
  const [open, setOpen] = useState(() => !collapsedIds(prefKey).includes(groupId))
  function toggle() {
    const ids = new Set(collapsedIds(prefKey))
    if (open) ids.add(groupId)
    else ids.delete(groupId)
    saveUserPref(prefKey, Array.from(ids))
    setOpen(!open)
  }
  return (
    <section style={{ marginBottom: open ? 28 : 20 }}>
      <h3 style={groupHeading}>
        <button
          type="button"
          onClick={() => toggle()}
          aria-expanded={open}
          aria-controls={listId}
          style={{
            display: 'inline-flex',
            maxWidth: '100%',
            textAlign: 'start',
            overflowWrap: 'anywhere',
            alignItems: 'center',
            gap: 6,
            padding: 0,
            background: 'none',
            border: 'none',
            color: 'inherit',
            font: 'inherit',
            cursor: 'pointer',
          }}
        >
          {open ? (
            <LuChevronDown size={16} aria-hidden="true" />
          ) : (
            <LuChevronRight size={16} aria-hidden="true" />
          )}
          <span>{heading}</span>
          {count !== undefined && (
            <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>({count})</span>
          )}
        </button>
      </h3>
      <div id={listId} hidden={!open}>
        {open && (
          <ul role="list" aria-label={heading} style={cardGrid}>
            {children}
          </ul>
        )}
      </div>
    </section>
  )
}
