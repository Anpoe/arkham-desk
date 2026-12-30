import { StageMenuItem } from './StageMenuItem'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { LuLink } from 'react-icons/lu'
import { cancelBtn, submitBtn } from './campaignEditorShared'
import Picker, { type Props, type Attempt } from './PreparedModulePicker'
export default function LinkPreparedModule(props: Props) {
  const scope = JSON.stringify([props.actor, props.cid])
  const [previous, setPrevious] = useState(scope)
  const { t } = useTranslation()
  const [open, toggle] = useState(false)
  const [pending, remember] = useState<Attempt>()
  const [success, notify] = useState('')
  if (previous !== scope) {
    setPrevious(scope)
    toggle(false)
    remember(undefined)
    notify('')
  }
  return (
    <>
      <StageMenuItem inline={props.primary}>
        <button
          type="button"
          aria-haspopup="dialog"
          disabled={props.disabled}
          style={{
            ...(props.primary ? submitBtn : cancelBtn),
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7,
            minHeight: 44,
          }}
          onClick={() => {
            notify('')
            toggle(true)
          }}
        >
          <LuLink size={16} aria-hidden="true" />
          {t('entryLink.open')}
        </button>
      </StageMenuItem>
      {success && (
        <span role="status" style={{ overflowWrap: 'anywhere' }}>
          {t('entryLink.success', { name: success })}
        </span>
      )}
      {open &&
        createPortal(
          <Picker
            key={scope}
            {...props}
            pending={pending}
            remember={remember}
            close={(title) => {
              toggle(false)
              if (title) {
                remember(undefined)
                notify(title)
                props.onLinked()
              }
            }}
          />,
          document.body
        )}
    </>
  )
}
