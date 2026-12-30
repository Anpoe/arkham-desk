import { useTranslation } from 'react-i18next'
import { LuChevronRight } from 'react-icons/lu'
import WikiMarkdown from './WikiMarkdown'

export default function CampaignAbout({ description }: { description: string }) {
  const { t } = useTranslation()
  return (
    <details className="stage-fold stage-about" open>
      <summary>
        {t('stage.description')}
        <LuChevronRight size={16} aria-hidden="true" />
      </summary>
      <WikiMarkdown body={description} />
    </details>
  )
}
