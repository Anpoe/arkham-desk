import './galleryToolbar.css'
import { useTranslation } from 'react-i18next'
import { LuLayoutGrid, LuFolders, LuList, LuPanelRight } from 'react-icons/lu'
import type { ReactNode } from 'react'
import type useMediaGallery from '../../hooks/useMediaGallery'
import type { MediaConfig } from './mediaConfig'

export interface GalleryToolbarProps {
  config: Pick<MediaConfig, 'i18n'>
  gallery: ReturnType<typeof useMediaGallery>
  leading?: ReactNode
  shown: boolean
  toggle: () => void
  size: number
  resize: (size: number) => void
}

export default function GalleryToolbar({
  config,
  gallery,
  leading,
  shown,
  toggle,
  size,
  resize,
}: GalleryToolbarProps) {
  const { t } = useTranslation()
  const view = gallery.grouped ? 'folders' : gallery.list ? 'list' : 'grid'
  const label = t('resourceBrowser.size')
  return (
    <div className="resource-controls">
      {leading && <div className="media-leading">{leading}</div>}
      {view !== 'list' && (
        <input
          type="range"
          min={90}
          max={320}
          step={10}
          aria-label={label}
          title={label}
          value={size}
          onChange={(e) => resize(Number(e.target.value))}
        />
      )}
      <div className="resource-modes">
        {(
          [
            ['grid', LuLayoutGrid],
            ['folders', LuFolders],
            ['list', LuList],
          ] as const
        ).map(([mode, Icon]) => {
          const name = t('resourceBrowser.' + mode)
          return (
            <button
              key={mode}
              id={mode === 'folders' ? config.i18n + '-group-toggle' : undefined}
              aria-pressed={mode === view}
              aria-label={name}
              title={name}
              onClick={() => {
                gallery.setGrouped(mode === 'folders')
                if (mode === 'list') gallery.chooseViewMode('list')
                else if (gallery.list) gallery.chooseViewMode('card')
              }}
            >
              <Icon size={16} />
            </button>
          )
        })}
      </div>
      <button
        aria-label={t('resourceBrowser.tree')}
        title={t('resourceBrowser.tree')}
        aria-expanded={shown}
        onClick={toggle}
      >
        <LuPanelRight size={16} />
      </button>
    </div>
  )
}
