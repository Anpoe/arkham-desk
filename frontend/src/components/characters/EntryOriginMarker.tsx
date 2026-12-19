import { useTranslation } from 'react-i18next'

interface Props {
  contentType?: string
  entry?: Record<string, unknown> | null
}

export default function EntryOriginMarker({ contentType, entry }: Props) {
  const { t } = useTranslation()
  let label = ''
  if (contentType === 'feature' && typeof entry?.level === 'number' && entry.level > 0) {
    label = t('characters.featureLevel', { level: entry.level })
  }
  if (contentType === 'trait') {
    const ancestry = entry?.race || entry?.species
    if (typeof ancestry === 'string') label = ancestry
  }
  return label ? (
    <span
      style={{
        color: 'var(--text-muted)',
        fontSize: 12,
        textAlign: 'right',
        whiteSpace: 'nowrap',
        flexShrink: 0,
      }}
    >
      {label}
    </span>
  ) : null
}
