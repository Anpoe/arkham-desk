import { useState, useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { LuFolder, LuEllipsis } from 'react-icons/lu'
import { useTranslation } from 'react-i18next'
import { mediaUrl } from '../../api'
import { getUserPrefs, saveUserPref } from '../../hooks/useUserPrefs'
import CharacterDialog from '../characters/CharacterDialog'
import type { MediaConfig, MediaItem } from './mediaConfig'

interface Props {
  config: MediaConfig
  folder: string
  href: string
  name: string
  count: number
  preview: (folder: string, offset?: number, limit?: number) => Promise<MediaItem[]>
  previewKey?: string
  selection?: ReactNode
  children: ReactNode
}

export default function FolderCover({
  config,
  folder,
  href,
  name,
  count,
  preview,
  previewKey,
  selection,
  children,
}: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<MediaItem[]>([])
  const [loaded, setLoaded] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const remaining = Math.min(24, count - loaded)
  async function more() {
    setBusy(true)
    setError(false)
    try {
      const rows = await preview(folder, loaded, remaining)
      setItems((prev) => [
        ...prev,
        ...rows.filter((item) => item[config.thumbnailFlag || 'has_thumbnail']),
      ])
      setLoaded(rows.length ? loaded + rows.length : count)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const key = 'cover:' + config.collection + ':' + folder
  const [chosen, choose] = useState(() => {
    const saved = getUserPrefs()[key]
    return typeof saved === 'string' ? saved : ''
  })
  const setCover = (id: string) => {
    choose(id)
    saveUserPref(key, id)
  }
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let stale = false
    const load = () =>
      void preview(folder)
        .then((rows) => {
          if (stale) return
          setLoaded(rows.length)
          setItems(rows.filter((item) => item[config.thumbnailFlag || 'has_thumbnail']))
        })
        .catch(() => {
          if (!stale) setItems([])
        })
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (entries.some((e) => e.isIntersecting)) {
                observer?.disconnect()
                load()
              }
            },
            { rootMargin: '200px' }
          )
    if (observer) observer.observe(el)
    else load()
    return () => {
      stale = true
      observer?.disconnect()
    }
  }, [preview, folder, previewKey, config])
  const images = chosen ? [{ id: chosen }] : items.slice(0, 3)
  const Icon = config.icon
  const label = t('resourceBrowser.actions') + ' · ' + name
  return (
    <div
      className="resource-cover"
      ref={ref}
      onContextMenu={(e) => {
        if (!selection) {
          e.preventDefault()
          setOpen(true)
        }
      }}
    >
      <Link to={href} title={name} aria-label={t('folderNav.open', { folder: name })}>
        <div className="resource-mosaic" data-count={images.length}>
          {images.length ? (
            images.map((item) => (
              <img
                key={item.id}
                src={mediaUrl(config.thumbnailUrl(item.id))}
                alt=""
                onError={() => {
                  if (chosen) choose('')
                  else setItems((old) => old.filter((entry) => entry.id !== item.id))
                }}
                loading="lazy"
              />
            ))
          ) : (
            <Icon size={38} />
          )}
        </div>
        <div className="resource-caption">
          <LuFolder size={16} />
          <span>{name}</span>
          <small>{count}</small>
        </div>
      </Link>
      <div className="resource-more">
        {selection || (
          <button title={label} aria-label={label} onClick={() => setOpen(true)}>
            <LuEllipsis size={18} />
          </button>
        )}
      </div>
      {open &&
        createPortal(
          <CharacterDialog title={name} maxWidth={440} onClose={() => setOpen(false)}>
            {children}
            {(count > 1 || chosen) && (
              <div className="resource-options">
                {items.map((item) => (
                  <button
                    key={item.id}
                    aria-pressed={chosen === item.id}
                    title={t('resourceBrowser.cover') + ' · ' + item.filename}
                    onClick={() => setCover(item.id)}
                  >
                    <img
                      src={mediaUrl(config.thumbnailUrl(item.id))}
                      alt={t('resourceBrowser.cover') + ' · ' + item.filename}
                    />
                  </button>
                ))}
                {remaining > 0 && (
                  <button disabled={busy} onClick={() => void more()}>
                    {t('systemEditor.loadMoreCovers', { count: remaining })}
                  </button>
                )}
                {error && <span role="alert">{t('common.error')}</span>}
                <button aria-pressed={!chosen} onClick={() => setCover('')}>
                  {t('resourceBrowser.auto')}
                </button>
              </div>
            )}
          </CharacterDialog>,
          document.body
        )}
    </div>
  )
}
