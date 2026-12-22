import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LuBookOpen, LuChevronRight, LuChevronDown } from 'react-icons/lu'
import { CATEGORY_ICONS } from '../../constants'
import { PREVIEW } from '../../hooks/useShelf'
import CategoryBookItem from './CategoryBookItem'
import type { ShelfItemProps, ShelfPages } from './ShelfNodeBody'
import LoadMoreSentinel from '../LoadMoreSentinel'

interface Props {
  columns: number
  category: string
  label: string
  count: number
  href: string
  collapsed: boolean
  toggle: () => void
  pages: ShelfPages
  load: (key: string) => void
  itemProps: ShelfItemProps
}

export default function CategoryShelf({
  columns,
  category,
  label,
  count,
  href,
  collapsed,
  toggle,
  pages,
  load,
  itemProps,
}: Props) {
  const { t } = useTranslation()
  const Icon = CATEGORY_ICONS[category] || LuBookOpen
  const key = PREVIEW + category
  const page = pages.get(key)
  const books = page?.items.slice(0, columns) ?? []
  const needsBooks =
    !page ||
    (!page.loading && !page.error && page.hasMore && books.length > 0 && books.length < columns)
  return (
    <section className="category-shelf" aria-label={label}>
      <header>
        <h2>
          <button onClick={toggle} aria-expanded={!collapsed}>
            {collapsed ? <LuChevronRight size={14} /> : <LuChevronDown size={14} />}
            <Icon size={19} />
            {label}
          </button>
        </h2>
        <span className="shelf-rule" />
        <Link to={href} aria-label={t('folderNav.open', { folder: label })}>
          {t('library.bookCount', { count })}
          <LuChevronRight size={15} />
        </Link>
      </header>
      {!collapsed && (
        <div className="shelf-strip">
          {needsBooks && <LoadMoreSentinel onVisible={() => load(key)} />}
          {page && !page.loading && (!!page.error || !page.items.length) && (
            <button className="book-open-folder" onClick={() => load(key)}>
              {t('files.retry')}
            </button>
          )}
          <ul className="card-list" role="list" style={{ '--columns': columns } as CSSProperties}>
            {books.map((book) => (
              <CategoryBookItem key={book.id} book={book} {...itemProps} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
