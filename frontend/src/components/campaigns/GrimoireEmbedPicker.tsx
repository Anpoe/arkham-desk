import { linkEmbed } from './linkEmbed'
import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  LuX,
  LuSearch,
  LuBookOpen,
  LuMap,
  LuUser,
  LuMusic,
  LuFile,
  LuBox,
  LuImage,
  LuPlus,
} from 'react-icons/lu'
import type { IconType } from 'react-icons'
import { campaigns, mediaUrl, type Schema } from '../../api'
import Spinner from '../Spinner'
import useDialogFocus from '../../hooks/useDialogFocus'
import { useEmbedLibrary } from './useEmbedLibrary'
import { useAuth } from '../../context/AuthContext'
import MarkdownFiles, { useMarkdownFiles } from './MarkdownFiles'
import ImageUploadPanel from './ImageUploadPanel'
import SegmentControl from './SegmentControl'
import { miniBtn, miniBtnGhost } from './embedPickerStyles'
import { buildEmbedGroups } from './embedPickerGroups'
import LazyImg from '../LazyImg'

type Resource = Schema<'LinkedResourceOut'>

const TYPE_ICON: Record<string, IconType | undefined> = {
  book: LuBookOpen,
  map: LuMap,
  token: LuUser,
  audio: LuMusic,
  model: LuBox,
  file: LuFile,
}

type Row = Pick<Resource, 'id' | 'resource_type' | 'resource_id' | 'name'> & {
  is_image?: boolean
  has_thumbnail?: boolean | null
}
interface GrimoireEmbedPickerProps {
  campaignId: string
  groupOrder?: string[] | null
  onInsert: (token: string) => void
  onClose: () => void
}

export default function GrimoireEmbedPicker({
  campaignId,
  groupOrder,
  onInsert,
  onClose,
}: GrimoireEmbedPickerProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  // Opens on the search box, as the old autoFocus did.
  useDialogFocus(dialogRef, { onClose, initialFocusRef: searchRef })
  const [resources, setResources] = useState<Resource[] | null>(null)
  const [categories, setCategories] = useState<Schema<'CampaignCategoryOut'>[]>([])
  const [activeGroup, setActiveGroup] = useState<string | null>(null) // null until groups load
  const [pageFor, setPageFor] = useState<string | null>(null) // book item awaiting a page number
  const [pageNum, setPageNum] = useState('')

  const auth = useAuth()
  const uploads = useMarkdownFiles()
  const [uploadOpen, setUploadOpen] = useState(false)
  const pageInputRef = useRef<HTMLInputElement>(null)

  // Clicking "at page" reveals the page input — focus it so the number can be
  // typed right away instead of requiring a second click.
  useEffect(() => {
    if (pageFor !== null) pageInputRef.current?.focus()
  }, [pageFor])

  useEffect(() => {
    if (!campaignId) {
      setResources([])
      return
    }
    campaigns
      .listResources(campaignId)
      .then((list) => setResources(list || []))
      .catch(() => setResources([]))
    // Categories only affect how rows are grouped, so a failure here degrades
    // to the built-in type tabs rather than blocking the picker.
    campaigns
      .listCategories(campaignId, 'resource')
      .then((list) => setCategories(list || []))
      .catch(() => setCategories([]))
  }, [campaignId])

  // The embed token for a resource. Images use the `image:` prefix so they render
  // inline; other files use `file:`; books optionally carry a page number.
  const tokenFor = (item: Row, page: string | null) => {
    if (item.resource_type === 'map' && item.is_image) return '[[gallery:' + item.resource_id + ']]'
    if (item.resource_type === 'file') {
      return item.is_image ? `[[image:${item.resource_id}]]` : `[[file:${item.resource_id}]]`
    }
    if (item.resource_type === 'book' && page) {
      return `[[book:${item.resource_id}:${page}]]`
    }
    return `[[${item.resource_type}:${item.resource_id}]]`
  }

  const insert = (item: Row, page: string | null) => {
    const token = tokenFor(item, page)
    if (
      !campaignId ||
      resources?.some(
        (r) => r.resource_id === item.resource_id && r.resource_type === item.resource_type
      )
    )
      return onInsert(token)
    void linkEmbed(campaignId, token).then(() => onInsert(token))
  }

  const handleUploaded = (created: { resource_id: string }) => {
    setUploadOpen(false)
    // The new image is a linked resource; embed it immediately.
    onInsert(`[[image:${created.resource_id}]]`)
  }

  const TYPE_LABELS: Record<string, string> = {
    model: t('nav.models'),
    book: t('resources.books'),
    map: t('resources.maps'),
    gallery: t('nav.gallery'),
    token: t('resources.tokens'),
    audio: t('resources.audio'),
    file: t('resources.files'),
  }

  const search = query.trim().toLowerCase()
  const matchesQuery = (r: Resource) => (r.name || '').toLowerCase().includes(search)

  const linked = buildEmbedGroups(
    resources || [],
    categories,
    groupOrder,
    (type) => TYPE_LABELS[type] || type
  )

  const canBrowse = !!auth?.user && auth.user.role !== 'guest'
  const sections = canBrowse ? ['gallery', 'map', 'book', 'token', 'audio', 'model'] : []
  const tabs = [
    ...sections.map((type) => ({
      key: 'library:' + type,
      label: type === 'book' ? t('nav.library') : TYPE_LABELS[type],
    })),
    ...linked
      .filter((g) => !canBrowse || g.key === 'type:file' || g.key.startsWith('cat:'))
      .map((g) => ({ key: g.key, label: g.label + ' (' + g.items.length + ')' })),
  ]
  const current = tabs.find((tab) => tab.key === activeGroup) ?? tabs[0]
  const type = current?.key.startsWith('library:') ? current.key.slice(8) : ''
  const [relatedOnly, setRelatedOnly] = useState(false)
  const { rows, error } = useEmbedLibrary(relatedOnly ? '' : type, query.trim())
  const [folder, setFolder] = useState('')
  const folders = [...new Set(rows?.map((r) => r.subtitle).filter(Boolean))].sort()
  const filtered: Row[] = type
    ? relatedOnly
      ? (resources ?? []).filter(
          (r) =>
            (r.resource_type === 'map' && r.is_image ? 'gallery' : r.resource_type) === type &&
            matchesQuery(r)
        )
      : (rows ?? []).filter((row) => !folder || row.subtitle === folder)
    : search
      ? (resources ?? []).filter(matchesQuery)
      : (linked.find((g) => g.key === current?.key)?.items ?? [])
  const loading = type && !relatedOnly ? rows === null : resources === null
  const placeholder = canBrowse ? '搜索资源' : t('wiki.embedSearchPlaceholder')

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'var(--scrim-strong)',
        zIndex: 1100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wiki-embed-picker-title"
        style={{
          background: 'var(--bg-panel)',
          border: '1px solid var(--border)',
          borderRadius: 16,
          padding: 24,
          width: '100%',
          maxWidth: 480,
          maxHeight: '80dvh',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          style={{
            position: 'absolute',
            top: 14,
            right: 14,
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: 'var(--text-muted)',
          }}
        >
          <LuX size={18} />
        </button>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            flexWrap: 'wrap',
            margin: '0 24px 16px 0',
          }}
        >
          <h2 id="wiki-embed-picker-title" style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>
            {t('wiki.embedPickerTitle')}
          </h2>
          {canBrowse && (
            <button
              type="button"
              aria-pressed={relatedOnly}
              disabled={!campaignId}
              title={!campaignId ? '未关联战役' : undefined}
              style={relatedOnly ? miniBtn : miniBtnGhost}
              onClick={() => {
                setRelatedOnly(!relatedOnly)
                setFolder('')
                setPageFor(null)
              }}
            >
              只显示相关战役
            </button>
          )}
        </div>
        {/* How many resources the search leaves, said as it narrows. */}
        <div role="status" className="sr-only">
          {search && resources !== null
            ? t('a11y.campaignNotes.resultCount', { count: filtered.length })
            : ''}
        </div>

        {uploadOpen ? (
          <ImageUploadPanel
            campaignId={campaignId}
            onUploaded={handleUploaded}
            onCancel={() => setUploadOpen(false)}
          />
        ) : (
          <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <LuSearch
                  size={14}
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                  }}
                />
                <input
                  ref={searchRef}
                  type="search"
                  autoComplete="off"
                  aria-label={placeholder}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setFolder('')
                  }}
                  placeholder={placeholder}
                  style={{
                    width: '100%',
                    padding: '9px 12px 9px 32px',
                    background: 'var(--bg-deep)',
                    border: '1px solid var(--border-control)',
                    borderRadius: 8,
                    color: 'var(--text)',
                    fontSize: 14,
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              {auth?.user?.role === 'admin' ? (
                <MarkdownFiles {...uploads} campaignId={campaignId} onInsert={onInsert} />
              ) : (
                campaignId && (
                  <button
                    type="button"
                    onClick={() => setUploadOpen(true)}
                    style={miniBtn}
                    title={t('wiki.uploadImage')}
                  >
                    <LuImage size={14} /> {t('wiki.uploadImage')}
                  </button>
                )
              )}
            </div>

            {(canBrowse || !search) && tabs.length > 1 && (
              <div style={{ marginBottom: 12, minWidth: 0, flexShrink: 0 }}>
                <SegmentControl
                  value={current?.key}
                  options={tabs}
                  onChange={(key) => {
                    setActiveGroup(key)
                    setFolder('')
                    setPageFor(null)
                  }}
                  equalWidth={false}
                  asTabs
                  label={t('wiki.embedCategoryTabs')}
                />
              </div>
            )}
            {type && folders.length > 0 && (
              <select
                className="md-field"
                style={{ marginBottom: 8, flexShrink: 0 }}
                aria-label="文件夹"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
              >
                <option value="">全部文件夹</option>
                {folders.map((path) => (
                  <option key={path} value={path}>
                    {path}
                  </option>
                ))}
              </select>
            )}
            {error && (
              <div role="alert" style={{ color: 'var(--danger)' }}>
                {error}
              </div>
            )}
            {type === 'gallery' && filtered.length > 0 ? (
              <div className="gallery-grid">
                {filtered.map((row) => (
                  <button type="button" key={row.id} onClick={() => insert(row, null)}>
                    <img
                      loading="lazy"
                      alt=""
                      src={mediaUrl(
                        '/maps/' + row.resource_id + (row.has_thumbnail ? '/thumbnail' : '/file')
                      )}
                    />
                    {row.name}
                  </button>
                ))}
              </div>
            ) : (
              <ul
                role="list"
                style={{ overflowY: 'auto', flex: 1, listStyle: 'none', margin: 0, padding: 0 }}
              >
                {loading ? (
                  <li style={{ display: 'flex', justifyContent: 'center', padding: 20 }}>
                    <Spinner size={18} />
                  </li>
                ) : filtered.length === 0 ? (
                  <li style={{ fontSize: 13, color: 'var(--text-muted)', padding: '10px 4px' }}>
                    {!type && resources?.length === 0
                      ? t('wiki.noLinkedResources')
                      : t('common.noResults')}
                  </li>
                ) : (
                  filtered.map((item) => {
                    const isImage = item.is_image
                    const Icon = isImage ? LuImage : TYPE_ICON[item.resource_type] || LuBookOpen
                    const key = item.id
                    const awaitingPage = pageFor === key
                    const thumbUrl = thumbnailUrl(campaignId, item)
                    return (
                      <li
                        key={key}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '8px 6px',
                          borderBottom: '1px solid var(--border)',
                        }}
                      >
                        <div
                          style={{
                            width: 28,
                            height: 28,
                            borderRadius: 4,
                            flexShrink: 0,
                            overflow: 'hidden',
                            background: 'var(--bg-deep)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {thumbUrl ? (
                            <LazyImg
                              src={thumbUrl}
                              alt=""
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            <Icon size={15} style={{ color: 'var(--text-muted)' }} />
                          )}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 13,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.name}
                          </div>
                        </div>

                        {awaitingPage ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <input
                              ref={pageInputRef}
                              type="number"
                              min="1"
                              value={pageNum}
                              onChange={(e) => setPageNum(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  insert(item, pageNum || null)
                                }
                              }}
                              placeholder={t('wiki.pageNum')}
                              aria-label={`${t('wiki.pageNum')}: ${item.name}`}
                              style={{
                                width: 64,
                                padding: '4px 6px',
                                background: 'var(--bg-deep)',
                                border: '1px solid var(--border-control)',
                                borderRadius: 6,
                                color: 'var(--text)',
                                fontSize: 12,
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => insert(item, pageNum || null)}
                              style={miniBtn}
                              title={t('wiki.insert')}
                              // Every row has these buttons; the name says which.
                              aria-label={`${t('wiki.insert')} ${item.name}`}
                            >
                              {t('wiki.insert')}
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: 6 }}>
                            {item.resource_type === 'book' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPageFor(key)
                                  setPageNum('')
                                }}
                                style={miniBtnGhost}
                                title={t('wiki.withPage')}
                                aria-label={`${t('wiki.withPage')} ${item.name}`}
                              >
                                {t('wiki.withPage')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => insert(item, null)}
                              style={miniBtn}
                              aria-label={`${t('wiki.insert')} ${item.name}`}
                            >
                              <LuPlus size={13} /> {t('wiki.insert')}
                            </button>
                          </div>
                        )}
                      </li>
                    )
                  })
                )}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// Thumbnail URL for a resource row, or null when there's nothing to show.
function thumbnailUrl(campaignId: string, item: Row): string | null {
  if (item.resource_type === 'file') {
    return item.is_image ? campaigns.fileUrl(campaignId, item.resource_id) : null
  }
  if (!item.has_thumbnail) return null
  // Audio has no thumbnail endpoint — it serves folder/embedded artwork instead.
  if (item.resource_type === 'audio') {
    return mediaUrl(`/audio/${item.resource_id}/artwork`)
  }
  const seg = item.resource_type === 'book' ? 'books' : `${item.resource_type}s`
  return mediaUrl(`/${seg}/${item.resource_id}/thumbnail`)
}
