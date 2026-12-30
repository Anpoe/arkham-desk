import { useTranslation } from 'react-i18next'
import type { Reference } from './reviewTypes'

export default function Citation({ value }: { value: Reference }) {
  const { t } = useTranslation()
  return (
    <div>
      {value.name} {value.resource_kind === 'book' && '· p. ' + value.page} ·{' '}
      {value.target_name && value.target_name + ' · '}
      {value.target.slice(-6)}
      {value.source_status && value.source_status !== 'current' && (
        <div role="status">
          {t(
            value.source_status === 'changed'
              ? 'hostConnection.sourceChanged'
              : 'hostConnection.sourceMissing'
          )}
        </div>
      )}
      {value.purpose && <div>{value.purpose}</div>}
      {value.quote && <q>{value.quote}</q>}
    </div>
  )
}
