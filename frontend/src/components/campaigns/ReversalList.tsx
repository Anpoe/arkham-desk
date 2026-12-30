import { useTranslation } from 'react-i18next'
import type { Reversal } from './reviewTypes'

export default function ReversalList({ rows }: { rows: Reversal[] }) {
  const { t } = useTranslation()
  return (
    <>
      {rows.map((x) => (
        <div key={x.person}>
          <strong>{x.name}</strong> ·{' '}
          {t(
            'hostConnection.' +
              (x.remove_person ? 'dropPerson' : x.remove_link ? 'dropLink' : 'keep')
          )}
          {x.retained && <div role="status">{t('hostConnection.inUse')}</div>}
        </div>
      ))}
    </>
  )
}
