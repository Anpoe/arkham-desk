import { LuScroll } from 'react-icons/lu'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useUISettings } from '../../context/UISettingsContext'
import { cancelBtn } from './campaignEditorShared'
import { createPortal } from 'react-dom'
import { SourcePicker } from './HostSourcePicker'
export function StartFrom({
  id,
  image = false,
  resourceTitle,
}: {
  id: string
  image?: boolean
  resourceTitle?: string
}) {
  const { t } = useTranslation()
  const [open, toggle] = useState(false)
  const { hide_campaigns } = useUISettings()
  const user = useAuth()?.user
  if (hide_campaigns || (!image && user?.role !== 'admin')) return null
  return (
    <>
      <button type="button" style={cancelBtn} onClick={() => toggle(true)}>
        {image && (
          <LuScroll
            size={14}
            aria-hidden="true"
            style={{ verticalAlign: 'middle', marginInlineEnd: 6 }}
          />
        )}
        {t(image ? 'hosting.pickTitle' : 'hosting.pickOpen')}
      </button>
      {open &&
        createPortal(
          <SourcePicker
            resourceTitle={resourceTitle}
            id={id}
            kind={image ? 'book' : 'module'}
            onClose={() => toggle(false)}
          />,
          document.body
        )}
    </>
  )
}
