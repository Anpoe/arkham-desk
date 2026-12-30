import { createPortal } from 'react-dom'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuBookOpen } from 'react-icons/lu'
import { cancelBtn } from './campaignEditorShared'
import Workspace, { type Props, type PrepTarget } from './PreparationWorkspace'
import './preparation.css'

export default function Preparation(
  props: Props & { shortcut?: PrepTarget; clearShortcut?: () => void }
) {
  const { host, locked } = props
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const title = t(
    locked
      ? 'prepare.view'
      : host.sessions.at(-1) && !host.sessions.at(-1)?.ended
        ? 'stage.preparing'
        : host.sessions.length
          ? 'prepare.next'
          : 'prepare.first'
  )
  return (
    <>
      <button className="stage-prepare" style={cancelBtn} title={title} aria-description={title} onClick={() => setOpen(true)}>
        <LuBookOpen size={16} aria-hidden="true" />
        <span>{title}</span>
        <span className="stage-prepare-short">{t('tableSettings.prep')}</span>
      </button>
      {(open || props.shortcut) &&
        createPortal(
          <Workspace
            {...props}
            title={title}
            initial={props.shortcut}
            close={() => {
              setOpen(false)
              props.clearShortcut?.()
              void props.refresh()
            }}
          />,
          document.body
        )}
    </>
  )
}
