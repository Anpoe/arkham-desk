import type { StageMenu } from './StageMenuItem'
import { useCallback, useState, useEffect, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { LuEllipsisVertical, LuSettings, LuUsers, LuArchive, LuTrash2 } from 'react-icons/lu'
import useExitPresence from '../../hooks/useExitPresence'
import useAnchoredMenu from '../../hooks/useAnchoredMenu'
import './hostPlay.css'
import useMenuKeyboard from '../../hooks/useMenuKeyboard'

const MENU_WIDTH = 240

/**
 * Consolidated campaign management actions (kebab): Edit, Convert to group, and
 * Archive/Unarchive. Follows BookActionsMenu's shape — a portalled, fixed-position
 * menu that repositions on scroll/resize so it can't be clipped by an ancestor,
 * and that `useAnchoredMenu` keeps inside the viewport when the trigger sits low
 * on the page.
 *
 * Deliberately excluded:
 *  - **Open notes** stays a standalone primary button; it's the main thing you
 *    come to this page to do, not a management action.
 *  - **Leave campaign** stays visible too. It applies to members rather than
 *    owners, so it never appears alongside these items anyway, and burying an
 *    exit behind a menu makes it harder to find than it should be.
 *  - Delete stays in Edit except for archived campaigns with a separate
 *    impact preview. Archived campaigns cannot be edited.
 *
 * Each item is optional: pass only the handlers the current user is entitled to
 * and the menu renders just those. It returns null when nothing is available,
 * so the caller doesn't need to guard it.
 */
export interface CampaignActionsMenuProps {
  stageMenu?: (menu: StageMenu | null) => void
  onRemoveArchived?: (() => void) | null
  onEdit?: (() => void) | null
  onConvert?: (() => void) | null
  onArchive?: (() => void) | null
  isArchived?: boolean
}

export default function CampaignActionsMenu({
  stageMenu,
  onEdit,
  onRemoveArchived,
  onConvert,
  onArchive,
  isArchived,
}: CampaignActionsMenuProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const mounted = useExitPresence(open)
  const {
    triggerRef,
    panelRef: menuRef,
    style: menuStyle,
    place,
  } = useAnchoredMenu(mounted, { width: MENU_WIDTH })
  // Portaled to <body>, so without this the items are out of Tab's reach.
  // The initial measurement pass is hidden and cannot accept focus.
  useMenuKeyboard(open && menuStyle.visibility === 'visible', menuRef, triggerRef, () =>
    setOpen(false)
  )

  useEffect(() => {
    if (!open) return
    const onDoc = (e: globalThis.MouseEvent) => {
      const target = e.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, triggerRef, menuRef])

  const attachActions = useCallback(
    (panel: HTMLDivElement | null) => {
      stageMenu?.(
        panel
          ? {
              panel,
              close: () => {
                triggerRef.current?.focus()
                setOpen(false)
              },
            }
          : null
      )
    },
    [stageMenu, triggerRef]
  )

  useEffect(() => {
    const panel = menuRef.current
    if (!open || !panel || !stageMenu || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [open, menuRef, stageMenu, place])

  // Nothing this user can do — render no trigger at all rather than an empty menu.
  if (!stageMenu && !onEdit && !onConvert && !onArchive && !onRemoveArchived) return null

  const run = (fn: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    triggerRef.current?.focus()
    setOpen(false)
    fn()
  }

  return (
    <>
      <button
        ref={triggerRef}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((o) => !o)
        }}
        aria-label={t('campaignDetail.actionsMenu')}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('campaignDetail.actionsMenu')}
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: '7px 10px',
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          borderRadius: 8,
          color: open ? 'var(--gold)' : 'var(--text-dim)',
          cursor: 'pointer',
          fontSize: 13,
        }}
      >
        <LuEllipsisVertical size={16} aria-hidden="true" />
      </button>

      {mounted &&
        createPortal(
          <div
            ref={menuRef}
            aria-hidden={!open}
            role="menu"
            className="grimoire-popover campaign-actions-menu"
            inert={!open}
            onClick={(e) => e.stopPropagation()}
            style={{
              ...menuStyle,
              zIndex: 2000,
              padding: '4px 0',
              borderRadius: 8,
              background: 'var(--bg-panel)',
              border: '1px solid var(--border)',
              boxShadow: '0 6px 20px var(--shadow)',
              // Clips the square-cornered first/last items to the panel's
              // radius. Horizontal only: `overflow: hidden` would override the
              // vertical scrolling the hook sets on an over-tall menu.
              overflowX: 'hidden',
            }}
          >
            {onEdit && (
              <button role="menuitem" onClick={run(onEdit)}>
                <LuSettings size={15} aria-hidden="true" />
                {t('campaignDetail.edit')}
              </button>
            )}
            {stageMenu && (
              <div role="none" className="campaign-stage-actions" ref={attachActions} />
            )}
            {onConvert && (
              <button
                role="menuitem"
                onClick={run(onConvert)}
                title={t('campaignDetail.convertHint')}
              >
                <LuUsers size={15} aria-hidden="true" />
                {t('campaignDetail.convertToGroup')}
              </button>
            )}
            {onRemoveArchived && isArchived && (
              <button
                role="menuitem"
                onClick={run(onRemoveArchived)}
                style={{ color: 'var(--danger)' }}
              >
                <LuTrash2 size={15} />
                {t('hosting.remove')}
              </button>
            )}
            {onArchive && (
              <button role="menuitem" onClick={run(onArchive)}>
                <LuArchive size={15} aria-hidden="true" />
                {isArchived ? t('campaignDetail.unarchive') : t('campaignDetail.archive')}
              </button>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
