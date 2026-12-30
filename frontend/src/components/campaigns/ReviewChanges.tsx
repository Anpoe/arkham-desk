import { useTranslation } from 'react-i18next'
import ReversalList from './ReversalList'
import Citation from './Citation'
import type { Changes } from './reviewTypes'

export default function ReviewChanges({ changes: c }: { changes: Changes }) {
  const { t } = useTranslation()
  return (
    <>
      {c.recover && <div role="alert">{t('hostConnection.recover')}</div>}
      {c.tags_before && (
        <div role="alert">
          {t('hostConnection.tags')} · {c.tags_before.join(' / ') || '—'} →{' '}
          {c.tags_after?.join(' / ') || '—'}
        </div>
      )}
      {c.previous_page && (
        <div role="alert">
          {t('hostConnection.edition')} · p. {c.previous_page} → p. {c.page} ·{' '}
          {c.after?.slice(0, 12)}
        </div>
      )}
      {c.settled_record && (
        <div role="alert">
          {t('hostConnection.settled')} · {c.settled_record}
        </div>
      )}
      {c.holders && (
        <div role="alert">
          {t('hostConnection.holder')} ·{' '}
          {c.holders.map((h) => h.name + ' × ' + h.quantity).join(' / ') || '—'}
          {c.latest && (
            <div>
              {t('hostConnection.latest')} · {c.latest.slice(-6)}
            </div>
          )}
        </div>
      )}
      {!!c.skipped?.length && (
        <div>
          {t('hostConnection.skipped')} · {c.skipped.map((i) => i + 1).join(', ')}
        </div>
      )}
      {c.session && <div>#{c.session}</div>}
      {c.after && !c.previous_page && (
        <div>
          {t('hostConnection.savedAs')} · {c.after}
        </div>
      )}
      {c.fields && (
        <div>
          {c.schema} · {c.version} · {t('hostConnection.affected')} {c.affected_campaigns}
        </div>
      )}
      {c.fields?.map((x) => (
        <div key={x.field}>
          {x.field} · {String(x.before ?? '—')} → {String(x.after)}
        </div>
      ))}
      {c.excerpt?.map((x) => (
        <div key={x.index}>
          #{x.index} · {x.adopted && t('hostConnection.adopted') + ' · '}
          {x.text}
        </div>
      ))}
      {c.name && (
        <strong>
          {c.name} {c.person && ' · ' + c.person} {c.page && ' · p. ' + c.page}
        </strong>
      )}
      {c.before && (
        <div className="review-before">
          {t('hostConnection.before')} ·{' '}
          {typeof c.before === 'string' ? c.before : <Citation value={c.before} />}
        </div>
      )}
      {c.stubs?.length ? (
        <div role="alert">
          {t('hostConnection.stubs')} · {c.stubs.join(' / ')}
        </div>
      ) : null}
      {c.undo && <ReversalList rows={c.undo} />}
      {c.citation && <Citation value={c.citation} />}
      {c.entries && (
        <div role="alert">
          {t('hostConnection.original')} · {t('hostConnection.affected')} {c.affected_campaigns}
        </div>
      )}
      {c.entries?.map((e, i) => (
        <div key={i}>
          <strong>{e.name}</strong> · {e.module.slice(-6)}
          {Object.entries(e.after ?? {}).map(([field, value]) => {
            const before = e.before?.[field]
            const present = (v: unknown) =>
              v == null ? '—' : typeof v === 'string' ? v : JSON.stringify(v)
            return present(before) === present(value) ? null : (
              <div key={field} className="review-before">
                {t('hostFields.' + field)} · {present(before)} → {present(value)}
              </div>
            )
          })}
        </div>
      ))}
    </>
  )
}
