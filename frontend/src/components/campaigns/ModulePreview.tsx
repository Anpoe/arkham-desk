import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { Schema } from '../../api'
import './campaignStage.css'

export default function ModulePreview({
  campaign,
  moduleId,
  title,
  counts,
  children,
}: {
  campaign?: string
  moduleId: string
  title: string
  counts?: Pick<Schema<'ModuleSummary'>, 'places' | 'scenes' | 'people'> | null
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div>
      {counts && (
        <div>
          {t('entryLink.counts', {
            places: counts.places,
            scenes: counts.scenes,
            people: counts.people,
          })}
        </div>
      )}
      <details className="stage-fold" key={JSON.stringify([campaign, moduleId])}>
        <summary>{t('stage.code')}</summary>
        {campaign && (
          <p>
            {t('entryLink.target')} · #{campaign}
          </p>
        )}
        <p>
          {title} · #{moduleId}
        </p>
        {children}
      </details>
    </div>
  )
}
