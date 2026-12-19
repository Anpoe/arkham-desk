import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuLink2, LuCheck, LuEllipsis, LuList, LuPencil, LuTrash2 } from 'react-icons/lu'
import { iconBtn } from './characterStyles'

interface Props {
  name: string
  editing: boolean
  canEdit: boolean
  canDelete: boolean
  toggleEntries: () => void
  link: () => void
  edit: () => void
  remove: () => void
}

export default function AdventureActions({
  name,
  editing,
  canEdit,
  canDelete,
  toggleEntries,
  link,
  edit,
  remove,
}: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  return (
    <div
      className="adventure-actions-menu"
      ref={root}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') close()
      }}
    >
      <button
        ref={trigger}
        type="button"
        style={iconBtn}
        aria-label={editing ? t('common.done') : t('adventureLog.more', { name })}
        aria-expanded={editing ? undefined : open}
        onClick={() => (editing ? toggleEntries() : setOpen(!open))}
      >
        {editing ? (
          <>
            <LuCheck size={16} />
            {t('common.done')}
          </>
        ) : (
          <LuEllipsis size={20} />
        )}
      </button>
      {open && (
        <div className="adventure-actions-popup">
          <button
            type="button"
            onClick={() => {
              close()
              toggleEntries()
            }}
          >
            <LuList size={15} />
            {t('adventureLog.editEntries')}
          </button>
          <button
            type="button"
            onClick={() => {
              close()
              link()
            }}
          >
            <LuLink2 size={15} />
            链接战役
          </button>
          <button
            type="button"
            disabled={!canEdit}
            aria-label={t('adventureLog.edit', { name })}
            onClick={() => {
              close()
              edit()
            }}
          >
            <LuPencil size={15} />
            {t('adventureLog.editAdventure')}
          </button>
          <button
            type="button"
            disabled={!canDelete}
            aria-label={t('adventureLog.remove', { name })}
            onClick={() => {
              close()
              remove()
            }}
          >
            <LuTrash2 size={15} />
            {t('adventureLog.deleteAdventure')}
          </button>
        </div>
      )}
    </div>
  )
}
