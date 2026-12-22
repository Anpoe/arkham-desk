import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { IconType } from 'react-icons'
import type { PinsHandle } from '../../hooks/usePins'
import Drawer from './ResourceDrawer'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  LuEllipsis,
  LuChevronRight,
  LuFolder,
  LuFolderOpen,
  LuFolders,
  LuPin,
  LuX,
} from 'react-icons/lu'
import Branch from './ResourceBranch'
import useSessionState from '../../hooks/useSessionState'
import { toTitleCase } from '../../utils'
import './resourceBrowser.css'

interface Props {
  groups: { total: number; groups: { path: string; count: number }[] } | null
  folder: string | null
  href: (path: string | null) => string
  mobile: boolean
  shown: boolean
  close: () => void
  collection: string
  actions?: (path: string) => void
  labelFor?: (path: string) => string
  iconFor?: (path: string) => IconType | undefined
  rootLabel?: string
  pins?: PinsHandle
  children: ReactNode
}

export default function ResourceTree({
  groups,
  folder,
  href,
  mobile,
  shown,
  close,
  collection,
  actions,
  labelFor,
  rootLabel,
  iconFor,
  pins,
  children,
}: Props) {
  const { t } = useTranslation()
  const [width, setWidth] = useSessionState('grimoire:resource-tree-width', 260)
  const [expanded, setExpanded] = useSessionState(
    'grimoire:resource-tree:' + collection,
    new Set<string>()
  )
  const panel = useRef<HTMLElement>(null)
  const drag = useRef<{ start: number; width: number } | null>(null)
  const resize = (value: number) => setWidth(Math.min(420, Math.max(200, value)))
  const { counts, branches } = useMemo(() => {
    const counts = new Map<string, number>()
    const branches = new Map<string, string[]>()
    for (const { path, count } of groups?.groups ?? []) {
      let parent = ''
      if (!path) continue
      for (const part of path.split('/')) {
        const key = parent ? parent + '/' + part : part
        if (!counts.has(key)) {
          const siblings = branches.get(parent) ?? []
          siblings.push(key)
          branches.set(parent, siblings)
        }
        counts.set(key, (counts.get(key) ?? 0) + count)
        parent = key
      }
    }
    const collator = new Intl.Collator(undefined, { numeric: true })
    for (const [parent, siblings] of branches)
      if (parent || !rootLabel) siblings.sort(collator.compare)
    // Promote whole branches without changing the underlying paths or totals.
    const targets = new Set(pins?.pins.map((pin) => pin.target))
    if (targets.size) {
      for (const [parent, siblings] of branches) {
        const remaining = siblings.filter((path) => !targets.has(path))
        if (remaining.length) branches.set(parent, remaining)
        else branches.delete(parent)
      }
      branches.set('', [...targets, ...(branches.get('') ?? [])])
    }
    return { counts, branches }
  }, [groups, rootLabel, pins?.pins])
  useEffect(() => {
    if (!folder) return
    const parts = folder.split('/')
    setExpanded(
      (prev) => new Set([...prev, ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))])
    )
    // Only reveal the newly navigated path, leaving manual collapses alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder])
  useEffect(() => {
    const list = panel.current?.querySelector('.resource-folders')
    const active = list?.querySelector<HTMLElement>('[aria-current]')
    if (list && active) {
      const bounds = list.getBoundingClientRect(),
        row = active.getBoundingClientRect()
      if (row.bottom > bounds.bottom || row.top < bounds.top)
        list.scrollTop += row.top - bounds.top - list.clientHeight / 3
    }
  }, [shown, folder, counts, expanded])
  function rows(parent: string, depth: number): ReactNode {
    return branches.get(parent)?.map((path) => {
      const name = labelFor
        ? labelFor(path)
        : collection === 'gallery' && path === 'char'
          ? '角色卡'
          : toTitleCase(path.split('/').pop()!)
      const open = expanded.has(path)
      const Icon =
        iconFor?.(path) ??
        (folder === path || (open && branches.has(path)) ? LuFolderOpen : LuFolder)
      return (
        <div key={path} className="resource-branch">
          <div
            className="resource-row"
            onContextMenu={
              actions
                ? (e) => {
                    e.preventDefault()
                    actions(path)
                  }
                : undefined
            }
            style={{ paddingInlineStart: Math.min(depth, 6) * 12 }}
          >
            {branches.has(path) ? (
              <button
                aria-expanded={open}
                aria-label={labelFor ? t('folderNav.open', { folder: name }) : name}
                onClick={() =>
                  setExpanded((old) => {
                    const next = new Set(old)
                    if (open) next.delete(path)
                    else next.add(path)
                    return next
                  })
                }
              >
                <LuChevronRight size={15} />
              </button>
            ) : (
              <span />
            )}
            {pins?.isPinned(path) && (
              <button
                className="resource-pin"
                aria-label={t('pins.unpin', { name })}
                title={t('pins.unpin', { name: path })}
                onClick={() => void pins.toggle(path)}
              >
                <LuPin size={15} aria-hidden="true" />
              </button>
            )}
            <Link
              to={href(path)}
              title={labelFor ? name : path}
              aria-label={counts.has(path) ? name + ' ' + counts.get(path) : name}
              aria-current={folder === path ? 'page' : undefined}
            >
              {!pins?.isPinned(path) && <Icon size={16} />}
              <span>{name}</span>
              <small>{counts.get(path)}</small>
            </Link>
            {actions && (
              <button
                className="resource-row-options"
                title={t('resourceBrowser.actions')}
                aria-label={t('resourceBrowser.actions') + ' · ' + name}
                onClick={() => actions(path)}
              >
                <LuEllipsis size={15} />
              </button>
            )}
          </div>
          {branches.has(path) && <Branch open={open}>{() => rows(path, depth + 1)}</Branch>}
        </div>
      )
    })
  }
  const tree = (
    <aside className="resource-tree" ref={panel}>
      <header>
        {t('resourceBrowser.tree')}
        <button data-close aria-label={t('common.close')} onClick={mobile ? undefined : close}>
          <LuX size={16} />
        </button>
      </header>
      <nav className="resource-folders" aria-label={t('resourceBrowser.tree')}>
        <div className="resource-row">
          <Link
            to={href(null)}
            aria-label={rootLabel ? rootLabel + ' ' + (groups?.total ?? 0) : undefined}
            aria-current={!folder ? 'page' : undefined}
          >
            <LuFolders size={17} />
            <span>{rootLabel ?? t('resourceBrowser.all')}</span>
            <small>{groups?.total}</small>
          </Link>
        </div>
        {rows('', 0)}
      </nav>
      {!mobile && (
        <div
          className="resource-resize"
          tabIndex={0}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('resourceBrowser.resize')}
          aria-valuemin={200}
          aria-valuemax={420}
          aria-valuenow={width}
          onKeyDown={(e) => {
            if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
              e.preventDefault()
              resize(width + (e.key === 'ArrowLeft' ? 16 : -16))
            }
          }}
          onPointerDown={(e) => {
            drag.current = { start: e.clientX, width }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (drag.current) resize(drag.current.width + drag.current.start - e.clientX)
          }}
          onLostPointerCapture={() => {
            drag.current = null
          }}
        />
      )}
    </aside>
  )
  return (
    <div
      className="resource-workspace"
      style={{ gridTemplateColumns: 'minmax(0,1fr) ' + (shown && !mobile ? width + 20 : 0) + 'px' }}
    >
      <div style={{ minWidth: 0 }}>{children}</div>
      {mobile ? (
        shown && <Drawer close={close}>{tree}</Drawer>
      ) : (
        <div className="resource-side" inert={!shown} data-open={shown}>
          {tree}
        </div>
      )}
    </div>
  )
}
