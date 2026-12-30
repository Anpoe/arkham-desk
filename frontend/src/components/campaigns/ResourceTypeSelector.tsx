import { useTranslation } from 'react-i18next'
import SegmentControl from './SegmentControl'

/** Campaigns and prep have different eligible types, but share their names and controls. */
export default function ResourceTypeSelector<K extends string>({
  types,
  value,
  onChange,
}: {
  types: readonly K[]
  value: K
  onChange: (key: K) => void
}) {
  const { t, i18n } = useTranslation()
  return (
    <SegmentControl
      label={t('a11y.campaign.resourceType')}
      options={types.map((key) => ({
        key,
        label: key === 'gallery' ? t('nav.gallery') : t('campaignEditor.resources.type_' + key),
      }))}
      equalWidth={i18n?.language?.startsWith('zh') ?? false}
      value={value}
      onChange={onChange}
    />
  )
}
