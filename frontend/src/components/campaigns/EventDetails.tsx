import { useTranslation } from 'react-i18next'
import type { EventEntry } from './reviewTypes'

export default function EventDetails({ entry: e }: { entry: EventEntry }) {
  const { t } = useTranslation()
  const tr = (k: string) => t('hostConnection.' + k)
  return (
    <>
      <div>
        {[
          '#' + e.session_number,
          e.time,
          e.place_name,
          e.scene_name,
          !e.item && e.names.join(' / '),
        ]
          .filter(Boolean)
          .join(' · ')}
      </div>
      {e.item && (
        <strong>
          {e.item} × {e.quantity} · {e.from_name && e.from_name + ' → '}
          {e.to_name}
        </strong>
      )}
      {!!e.known_names.length && (
        <div>
          {tr('aware')} · {e.known_names.join(' / ')}
        </div>
      )}
      {e.uncertainty && (
        <div>
          {tr('uncertain')} · {e.uncertainty}
        </div>
      )}
      {e.settled_record && (
        <div>
          {tr('settled')} · {e.settled_record.slice(-6)}
        </div>
      )}
      {e.previous && (
        <div>
          {tr('latestReview')} · {e.previous}
        </div>
      )}
      {e.reason && (
        <div>
          {tr('correctionReason')} · {e.reason}
        </div>
      )}
      {!!e.affected.length && (
        <div>
          {tr('impact')} · {e.affected.map((x) => x.slice(-6)).join(' / ')}
        </div>
      )}
      <div className="review-before">
        {tr(e.source.startsWith('external:') ? 'unverified' : 'evidence')} · {e.source}
        <br />
        <q>{e.quote}</q>
      </div>
    </>
  )
}
