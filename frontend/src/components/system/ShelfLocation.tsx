import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LuChevronRight, LuDownload, LuBookOpen } from 'react-icons/lu'
import type useShelfDirectory from './useShelfDirectory'
import type { SystemCategorySectionProps } from './SystemCategorySection'
import { categoryDepth } from './folderTree'
import { nodeScope } from './shelfTree'
import FolderTagRow from '../media/FolderTagRow'
import RescanButton from '../RescanButton'

interface Props extends Pick<SystemCategorySectionProps, 'system' | 'onDownload' | 'isEditor'> {
  directory: ReturnType<typeof useShelfDirectory>
  labelFor: (path: string) => string
  count: number | null
  tags: Record<string, string[]>
  editing: string | null
  edit: (key: string | null) => void
  save: (key: string, tags: string[]) => void
}
export default function ShelfLocation({
  directory,
  labelFor,
  system,
  count,
  onDownload,
  isEditor,
  tags,
  editing,
  edit,
  save,
}: Props) {
  const { t } = useTranslation()
  const { path, active, href } = directory
  const heading = useRef<HTMLElement>(null)
  const previous = useRef(path)
  useEffect(() => {
    if (previous.current === path) return
    previous.current = path
    heading.current?.scrollIntoView?.({ block: 'nearest' })
    heading.current?.focus({ preventScroll: true })
  }, [path])
  const tagKey = active?.path ? system.id + '/' + active.category + '/' + active.path : null
  const parts = path?.split('/') ?? []
  const all = t('resourceBrowser.allBooks')
  return (
    <nav
      ref={heading}
      tabIndex={-1}
      className="book-location focus-target"
      aria-label={t('folderNav.pathLabel')}
    >
      <LuBookOpen size={17} />
      {path ? <Link to={href(null)}>{all}</Link> : <strong>{all}</strong>}
      {parts.map((_, i) => {
        const current = parts.slice(0, i + 1).join('/')
        return (
          <span key={current}>
            <LuChevronRight size={14} />
            {current === path ? (
              <strong aria-current="page">{labelFor(current)}</strong>
            ) : (
              <Link to={href(current)}>{labelFor(current)}</Link>
            )}
          </span>
        )
      })}
      {count !== null && <small>{t('library.bookCount', { count })}</small>}
      {active && path && (
        <div>
          {tagKey && (
            <FolderTagRow
              tags={tags[tagKey] ?? []}
              editing={editing === tagKey}
              canTag={isEditor}
              i18n="systemDetail"
              resourceType="book"
              onEdit={() => edit(tagKey)}
              onCancel={() => edit(null)}
              onSave={(values) => save(tagKey, values)}
            />
          )}
          <button
            className="book-open-folder"
            title={t('systemDetail.download')}
            aria-label={t('a11y.downloadNamed', { name: labelFor(path) })}
            onClick={() =>
              onDownload({
                title: labelFor(path),
                params: {
                  type: active.path ? 'book_folder' : 'system_category',
                  id: system.id,
                  category: active.category,
                  folder: active.path || undefined,
                },
              })
            }
          >
            <LuDownload size={15} />
          </button>
          {isEditor && (
            <RescanButton
              scope={nodeScope(active, categoryDepth(system), system.scope_path || null)}
            />
          )}
        </div>
      )}
    </nav>
  )
}
