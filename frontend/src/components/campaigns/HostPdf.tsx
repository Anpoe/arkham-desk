import { useState } from 'react'
import { LuFileUp } from 'react-icons/lu'
import { useUISettings } from '../../context/UISettingsContext'
import CharacterDialog from '../characters/CharacterDialog'
import { cancelBtn } from './campaignEditorShared'
import { ImportForm } from './HostImport'
export function ImportPdf({ actor }: { actor: string }) {
  const [show, toggle] = useState(false)
  const { hide_campaigns } = useUISettings()
  if (hide_campaigns) return null
  return (
    <>
      <button
        type="button"
        style={{
          ...cancelBtn,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          minHeight: 36,
          padding: '6px 12px',
          whiteSpace: 'nowrap',
        }}
        onClick={() => toggle(true)}
      >
        <LuFileUp size={15} aria-hidden="true" />
        导入主持 PDF
      </button>
      {show && (
        <CharacterDialog title="导入主持 PDF" maxWidth={480} onClose={() => toggle(false)}>
          <ImportForm actor={actor} />
        </CharacterDialog>
      )}
    </>
  )
}
