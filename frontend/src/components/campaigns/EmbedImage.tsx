import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuMap, LuImages } from 'react-icons/lu'
import LazyImg from '../LazyImg'
import ImageLightbox from './ImageLightbox'

/** An image embed: inline in the note, full screen on a click. */
export default function EmbedImage({
  src,
  map = false,
  name = '',
}: {
  src: string
  map?: boolean
  name?: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className="embedded-art"
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('wiki.embed_imageOpen')}
        title={t('wiki.embed_imageOpen')}
        style={{
          display: 'block',
          position: 'relative',
          width: 'fit-content',
          overflow: 'hidden',
          maxWidth: '100%',
          margin: '8px 0',
          padding: 0,
          border: 'none',
          background: 'none',
          cursor: 'zoom-in',
        }}
      >
        <LazyImg
          src={src}
          alt={name}
          style={{
            maxHeight: 'min(55vh,440px)',
            width: 'auto',
            height: 'auto',
            objectFit: 'contain',
            maxWidth: '100%',
            borderRadius: 8,
            display: 'block',
          }}
        />
        <span
          className="embedded-kind"
          style={{
            position: 'absolute',
            right: 7,
            top: 7,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 9px',
            background: '#100e0bea',
            border: '1px solid #ffffff35',
            color: '#fff',
            borderRadius: 8,
            fontSize: 13,
          }}
        >
          {map ? <LuMap color="#66b5ff" /> : <LuImages color="#e8ba63" />}
          {t(map ? 'nav.maps' : 'nav.gallery')}
        </span>
      </button>
      {open && <ImageLightbox src={src} onClose={() => setOpen(false)} />}
    </>
  )
}
