import { createPortal } from 'react-dom'
import { imageSources, mediaUrl } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { ghostBtn } from '../characters/characterStyles'
import ImageSourceBrowser, { type ImageSourcePick } from '../images/ImageSourceBrowser'
import type { Source } from './stageModel'
import { useArtPosition, type FocusPoint } from './stageArtPosition'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuExpand, LuChevronLeft, LuChevronRight, LuImageOff } from 'react-icons/lu'
import { assetSrc } from '../../views/table/sceneReading'
import type { Attachment } from '../../views/table/moduleResources'
import { frameIllustration } from './stageFraming'
import ImageLightbox from './ImageLightbox'

export type Cover = { src: string; focus: number }
type Selection = Pick<ImageSourcePick, 'source_type' | 'source_id' | 'name'>
type Settings = { selected?: Selection; points?: Record<string, FocusPoint> }
function read(key: string): Settings {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}')
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

function librarySrc(type: string, id: string) {
  if (type === 'map' || type === 'gallery')
    return mediaUrl('/maps/' + encodeURIComponent(id) + '/file')
  if (type === 'token') return mediaUrl('/tokens/' + encodeURIComponent(id) + '/file')
  return type === 'book' || type === 'audio' ? imageSources.thumbUrl(type, id) : null
}

export default function StageArt({
  number,
  editable,
  modules,
  storageKey,
  photos,
  cover,
  title,
}: {
  number?: number
  editable: boolean
  modules: Source[]
  storageKey: string
  photos: Attachment[]
  cover?: Cover
  title: string
}) {
  const { t } = useTranslation()
  const [index, setIndex] = useState(0)
  const [reset, reframe] = useState(0)
  const [zoom, setZoom] = useState(false)
  const [failed, mark] = useState<string[]>([])
  const [settings, update] = useState(() => read(storageKey))
  const [error, warn] = useState(false)
  const [picker, show] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const pending = useRef<ImageSourcePick | null | undefined>(undefined)
  const save = (next: Settings) => {
    update(next)
    try {
      if (next.selected || next.points) localStorage.setItem(storageKey, JSON.stringify(next))
      else localStorage.removeItem(storageKey)
      warn(false)
    } catch {
      warn(true)
    }
  }
  const photo = (a: Attachment) => ({
    src: assetSrc(a),
    alt: a.title,
    focus: 50,
    key: 'map:' + a.id,
    frame: a.kind === 'gallery' && !!a.page,
  })
  const album = photos.length
    ? photos.map(photo)
    : cover
      ? [{ ...cover, alt: title, key: 'banner', frame: false }]
      : []
  const chosen = settings.selected
  const prep = (a: Attachment) => !!a.id && (a.kind === 'map' || a.kind === 'gallery')
  if (chosen && typeof chosen.source_id === 'string') {
    const id = chosen.source_id
    const type = chosen.source_type
    const linked =
      type === 'campaign_file'
        ? modules.flatMap((m) => m.assets ?? []).find((a) => prep(a) && a.id === id)
        : undefined
    const src = librarySrc(type, id)
    const selected = linked
      ? photo(linked)
      : src
        ? { src, alt: chosen.name || title, focus: 50, key: type + ':' + id, frame: false }
        : null
    if (selected) {
      const n = album.findIndex((a) => a.src === selected.src)
      if (n >= 0) album.unshift(...album.splice(n, 1))
      else album.unshift(selected)
    }
  }
  const current = index < album.length ? index : 0
  const art = album[current]
  const position = useArtPosition(
    (point) => save({ ...settings, points: { ...settings.points, [art.key]: point } }),
    () => show(true)
  )
  const point = art && settings.points?.[art.key]
  const gone = art && failed.includes(art.src)
  const move = (delta: number) => setIndex((current + delta + album.length) % album.length)
  const enlarge = t('stage.enlarge', { name: art?.alt || title })
  const select = (pick: ImageSourcePick | null) => {
    if (pick) {
      const { source_type, source_id, name } = pick
      save({ ...settings, selected: { source_type, source_id, name } })
    } else {
      save({})
      reframe((n) => n + 1)
    }
    setIndex(0)
    mark([])
  }
  const images = () =>
    Array.from(
      new Map(
        [...photos, ...modules.flatMap((m) => m.assets ?? [])]
          .filter(prep)
          .map((a) => [a.id, { id: a.id, name: a.title, url: assetSrc(a) }])
      ).values()
    )
  const controls = (
    <>
      {' '}
      {error && (
        <span className="stage-art-status" role="alert">
          {t('stage.artFailed')}
        </span>
      )}
      {picker &&
        editable &&
        createPortal(
          <CharacterDialog
            title={
              <span className="stage-art-title" title={title}>
                {t(art ? 'stage.changeArt' : 'stage.addArt')} · {title}
              </span>
            }
            maxWidth={720}
            onClose={() => {
              show(false)
              // Commit after exit so switching between the number and photo
              // never remounts the open dialog or loses its keyboard focus.
              if (pending.current !== undefined) {
                select(pending.current)
                pending.current = undefined
                requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
              }
            }}
          >
            {(dismiss) => (
              <div className="stage-art-browser">
                <ImageSourceBrowser
                  campaignImages={images()}
                  campaignTabLabel={t('stage.prepArt')}
                  types={['gallery', 'map', 'token', 'book', 'audio']}
                  initialTab="gallery"
                  onChange={(pick) => {
                    if (pick) {
                      pending.current = pick
                      dismiss()
                    }
                  }}
                />
                <button
                  type="button"
                  style={ghostBtn}
                  onClick={() => {
                    pending.current = null
                    dismiss()
                  }}
                >
                  {t('stage.resetArt')}
                </button>
              </div>
            )}
          </CharacterDialog>,
          document.body
        )}
    </>
  )
  if (!art) {
    if (!number) return null
    const digits = String(number).padStart(2, '0')
    return editable ? (
      <>
        <button
          ref={trigger}
          type="button"
          className="desk-numeral"
          aria-haspopup="dialog"
          title={t('stage.addArt')}
          aria-label={t('stage.addArt') + ' · ' + digits}
          onClick={() => show(true)}
        >
          {digits}
        </button>
        {controls}
      </>
    ) : (
      <div className="desk-numeral" aria-hidden="true">
        {digits}
      </div>
    )
  }
  return (
    <div
      className="stage-visual"
      onKeyDown={(e) => {
        if (zoom || picker || album.length < 2) return
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          move(e.key === 'ArrowRight' ? 1 : -1)
        }
      }}
    >
      {gone ? (
        <div className="stage-art-error">
          <LuImageOff />
          {t('stage.noImage')}
          <button type="button" className="stage-link" onClick={() => mark([])}>
            {t('stage.again')}
          </button>
          {editable && (
            <button type="button" className="stage-link" onClick={() => show(true)}>
              {t('stage.changeArt')}
            </button>
          )}
        </div>
      ) : (
        <>
          <button
            type="button"
            ref={trigger}
            className="stage-zoom"
            data-editable={editable || undefined}
            title={editable ? t('stage.artHint') : enlarge}
            aria-label={editable ? t('stage.changeArt') + ' · ' + art.alt : enlarge}
            aria-description={editable ? t('stage.artHint') : undefined}
            aria-haspopup="dialog"
            {...(editable ? position : { onClick: () => setZoom(true) })}
          >
            <img
              key={art.src + ':' + reset}
              src={art.src}
              draggable={false}
              style={{
                objectPosition: point ? point.x + '% ' + point.y + '%' : '50% ' + art.focus + '%',
              }}
              alt={art.alt || title}
              onLoad={(e) => {
                if (!point && art.frame) frameIllustration(e.currentTarget)
              }}
              onError={() => mark((old) => [...old, art.src])}
            />
          </button>
          <button
            type="button"
            className="stage-enlarge"
            aria-label={enlarge}
            title={enlarge}
            aria-haspopup="dialog"
            onClick={() => setZoom(true)}
          >
            <LuExpand size={17} />
          </button>
        </>
      )}
      {controls}
      {album.length > 1 && (
        <div className="stage-photo-nav">
          <button type="button" aria-label={t('stage.prevImage')} title={t('stage.prevImage')} onClick={() => move(-1)}>
            <LuChevronLeft size={18} />
          </button>
          <span aria-live="polite">
            {current + 1} / {album.length}
          </span>
          <button type="button" aria-label={t('stage.nextImage')} title={t('stage.nextImage')} onClick={() => move(1)}>
            <LuChevronRight size={18} />
          </button>
        </div>
      )}
      {zoom && (
        <ImageLightbox
          animate
          src={art.src}
          alt={art.alt || title}
          onClose={() => setZoom(false)}
        />
      )}
    </div>
  )
}
