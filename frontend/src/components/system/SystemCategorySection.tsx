import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { LuFileText, LuChevronDown, LuChevronRight, LuDownload, LuFolderOpen } from 'react-icons/lu'
import { CATEGORY_ICONS } from '../../constants'
import { Link } from 'react-router-dom'
import { useShelfLabel } from './useShelfDirectory'
import RescanButton from '../RescanButton'
import CategoryShelf from './CategoryShelf'
import ShelfNodeBody from './ShelfNodeBody'
import { categoryDepth } from './folderTree'
import { nodeScope } from './shelfTree'
import type { ShelfNode } from './shelfTree'
import type { FolderOrder, ShelfItemProps, ShelfPages } from './ShelfNodeBody'
import type { ShelfDownload } from './BookFolderGroup'

export interface SystemCategorySectionProps extends ShelfItemProps {
  shelfColumns?: number
  hrefFor?: (path: string | null) => string
  cat: string
  node: ShelfNode
  pages: ShelfPages
  onLoadNode: (key: string) => void
  folderOrder: FolderOrder
  system: {
    id: string
    name: string
    scope_path?: string | null
    is_one_page?: boolean
    category_depth?: number | null
    parent_id?: string | null
  }
  isCollapsed: boolean
  isEditor: boolean
  onToggleCat: () => void
  collapsedSubfolders: Set<string>
  onToggleSubfolder: (key: string) => void
  bookFolderTags?: Record<string, string[]>
  editingFolderKey?: string | null
  onEditFolder?: (fullPath: string | null) => void
  onSaveBookFolderTags?: (fullPath: string, tags: string[]) => void
  booksContainerStyle?: CSSProperties
  onDownload: (download: ShelfDownload) => void
}

/**
 * One collapsible category section within SystemDetailView: the category header
 * (icon, label, count, download, rescan) and its books, grouped by subfolder when
 * present. Extracted from SystemDetailView (issue #152).
 *
 * The category is the root node of the server-built shelf tree (shelfTree.ts):
 * its count and subfolders come from `/book-groups`, and its books page in
 * through ShelfNodeBody while it is open (issue #221).
 *
 * Props:
 *   cat, node            – category slug and its shelf-tree root
 *   pages, onLoadNode    – the shelf's paged lists and loader (useShelf)
 *   folderOrder          – { sort, order, placement } for ordering folders among
 *                          books (see shelfTree's orderedNodeEntries)
 *   system               – system object (id/name for downloads, rescan scopes)
 *   isCollapsed          – whether this category is collapsed
 *   onToggleCat          – () => void
 *   collapsedSubfolders  – Set of collapsed subfolder keys
 *   onToggleSubfolder    – (key) => void
 *   editingBookId, setEditingBookId
 *   allTags, existingCategories
 *   card, compact, list  – view-mode flags
 *   booksContainerStyle  – grid/list container style
 *   isEditor
 *   onSaveBook, onDownload
 *   bulkMode, selectedBookIds, onToggleBook
 */
export default function SystemCategorySection({
  cat,
  hrefFor,
  shelfColumns,
  node,
  pages,
  onLoadNode,
  folderOrder,
  system,
  isCollapsed,
  onToggleCat,
  collapsedSubfolders,
  onToggleSubfolder,
  bookFolderTags,
  editingFolderKey,
  onEditFolder,
  onSaveBookFolderTags,
  editingBookId,
  setEditingBookId,
  allTags,
  existingCategories,
  systemGenres,
  card,
  compact,
  list,
  booksContainerStyle,
  isEditor,
  onSaveBook,
  onDownload,
  bulkMode,
  selectedBookIds,
  onToggleBook,
  onVariantsChanged,
}: SystemCategorySectionProps) {
  const { t } = useTranslation()
  const CatIcon = CATEGORY_ICONS[cat] || LuFileText
  const depth = categoryDepth(system)
  const labelFor = useShelfLabel()
  const catLabel = labelFor(node, system)

  const itemProps: ShelfItemProps = {
    card,
    compact,
    list,
    editingBookId,
    setEditingBookId,
    allTags,
    existingCategories,
    systemGenres,
    isEditor,
    onSaveBook,
    bulkMode,
    selectedBookIds,
    onToggleBook,
    onVariantsChanged,
  }
  const folderProps = {
    pages,
    onLoadNode,
    folderOrder,
    systemId: system.id,
    collapsed: collapsedSubfolders,
    onToggle: onToggleSubfolder,
    isEditor,
    onDownload,
    booksContainerStyle,
    itemProps,
    categoryDepth: depth,
    scopeFallback: system.scope_path || null,
    bookFolderTags,
    editingFolderKey,
    onEditFolder,
    onSaveBookFolderTags,
  }

  if (hrefFor && card && shelfColumns)
    return (
      <CategoryShelf
        columns={shelfColumns}
        category={cat}
        label={catLabel}
        count={node.count}
        href={hrefFor(cat)}
        collapsed={isCollapsed}
        toggle={onToggleCat}
        pages={pages}
        load={onLoadNode}
        itemProps={itemProps}
      />
    )
  const body = !isCollapsed && (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <ShelfNodeBody
        node={node}
        pages={pages}
        onLoadNode={onLoadNode}
        folderOrder={folderOrder}
        itemProps={itemProps}
        folderProps={folderProps}
        depth={0}
        containerStyle={booksContainerStyle}
      />
    </div>
  )

  return (
    <div
      className={hrefFor ? 'book-section' : undefined}
      style={hrefFor ? undefined : { marginBottom: 32 }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: hrefFor ? undefined : isCollapsed ? 0 : 16,
        }}
      >
        {/* The toggle inside a heading: each category is a stop for a screen
            reader's heading navigation, and still opens from the same button. */}
        <h2 style={{ flex: 1, margin: 0, font: 'inherit', letterSpacing: 'normal' }}>
          <button
            onClick={onToggleCat}
            aria-expanded={!isCollapsed}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: '4px 0',
              textAlign: 'left',
            }}
          >
            {isCollapsed ? (
              <LuChevronRight size={15} color="var(--gold-dim)" />
            ) : (
              <LuChevronDown size={15} color="var(--gold-dim)" />
            )}
            <CatIcon size={15} color="var(--gold-dim)" />
            <span style={{ fontSize: 17, color: 'var(--gold-dim)', fontWeight: 600 }}>
              {catLabel}
            </span>
            <span
              style={{
                fontSize: 14,
                color: 'var(--text-muted)',
                fontFamily: 'Alegreya Sans, sans-serif',
                fontWeight: 400,
              }}
            >
              ({node.count})
            </span>
          </button>
        </h2>
        {hrefFor && (
          <Link
            className="book-open-folder"
            to={hrefFor(cat)}
            title={t('folderNav.open', { folder: catLabel })}
            aria-label={t('folderNav.open', { folder: catLabel })}
          >
            <LuFolderOpen size={16} />
          </Link>
        )}
        <button
          onClick={() =>
            onDownload({
              title: `${catLabel} — ${system.name}`,
              params: { type: 'system_category', id: system.id, category: cat },
            })
          }
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '3px 8px',
            borderRadius: 5,
            fontSize: 12,
            color: 'var(--text-muted)',
            border: '1px solid var(--border)',
            background: 'var(--bg-card)',
            cursor: 'pointer',
            flexShrink: 0,
          }}
          title={t('systemDetail.download')}
          // "Download" alone, once per category, says nothing about which.
          aria-label={t('a11y.downloadNamed', { name: catLabel })}
        >
          <LuDownload size={11} /> {t('systemDetail.download')}
        </button>
        {isEditor && <RescanButton scope={nodeScope(node, depth, system.scope_path || null)} />}
      </div>
      {body}
    </div>
  )
}
