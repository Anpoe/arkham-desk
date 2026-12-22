import ImageEditor from '../images/ImageEditor'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { files } from '../../api'
import { useAuth } from '../../context/AuthContext'
import useAsyncAction from '../../hooks/useAsyncAction'
import { LIBRARY_CHANGED } from '../../hooks/useFileActions'
import BookActionsMenu from '../system/BookActionsMenu'
import BulkEditModal from '../BulkEditModal'
import type { MediaConfig, MediaItem } from './mediaConfig'

export default function MediaActions({
  onImageSaved,
  config,
  item,
  label,
  hovered,
  list,
}: {
  onImageSaved?: () => void
  config: MediaConfig
  item: MediaItem
  label: string
  hovered: boolean
  list?: boolean
}) {
  const [editingImage, setEditingImage] = useState(false)
  const navigate = useNavigate()
  const { t } = useTranslation()
  const role = useAuth()?.user?.role
  const [record, edit] = useState<Awaited<ReturnType<typeof files.record>> | null>(null)
  const { run, error, busy } = useAsyncAction()
  const { type } = config
  if (type === 'model') return null
  const openEditor = () =>
    void run(async () => {
      const full = await files.record(type, item.id)
      if (!full?.id) throw Error(t('files.metadataLoadFailed'))
      edit(full)
    })
  return (
    <>
      {editingImage && (
        <ImageEditor
          id={item.id}
          onClose={() => setEditingImage(false)}
          onSave={() => {
            onImageSaved?.()
            window.dispatchEvent(new Event(LIBRARY_CHANGED))
          }}
        />
      )}
      <BookActionsMenu
        onImageEdit={
          type === 'map' && role === 'admin' && /\.(png|jpe?g|webp)$/i.test(item.filename || '')
            ? () => setEditingImage(true)
            : undefined
        }
        book={{
          id: item.id,
          title: label,
          filename: item.filename,
          relative_path: item.relative_path,
          variant_count: item.variant_count,
        }}
        media={{ type, collection: config.downloadType, list, hovered }}
        onDetails={() => void navigate(config.detailPath(item.id))}
        onEdit={role === 'admin' || role === 'gm' ? openEditor : undefined}
        editing={busy || !!record || editingImage}
      />
      {error && (
        <span role="alert" style={{ position: 'relative', zIndex: 4, color: 'var(--danger)' }}>
          {error}
        </span>
      )}
      {record &&
        createPortal(
          <BulkEditModal
            type={type}
            items={[record]}
            onClose={() => edit(null)}
            onSaved={() => {
              edit(null)
              window.dispatchEvent(new Event(LIBRARY_CHANGED))
            }}
          />,
          document.body
        )}
    </>
  )
}
