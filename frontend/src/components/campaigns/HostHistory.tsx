import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuHistory } from 'react-icons/lu'
import CharacterDialog from '../characters/CharacterDialog'
import { cancelBtn } from './campaignEditorShared'
import History from './HostCreations'
export default function HostHistory({ actor }: { actor: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        aria-label={t('hosting.history')}
        title={t('hosting.history')}
        style={{ ...cancelBtn, display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px' }}
        onClick={() => setOpen(true)}
      >
        <LuHistory size={15} />
        {t('hosting.history')}
      </button>
      {open && (
        <CharacterDialog maxWidth={520} title={t('hosting.history')} onClose={() => setOpen(false)}>
          <History key={actor} actor={actor} />
        </CharacterDialog>
      )}
    </>
  )
}
