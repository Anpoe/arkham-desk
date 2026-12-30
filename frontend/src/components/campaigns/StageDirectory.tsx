import { useState } from 'react'
import { LuChevronRight } from 'react-icons/lu'
import { useTranslation } from 'react-i18next'
import type { Scene } from './stageModel'
export default function SceneList({
  rows,
  pick,
  choose,
}: {
  rows: Scene[]
  pick?: Scene
  choose: (row: Scene) => void
}) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState('')
  const query = filter.trim().toLowerCase()
  const results = rows.filter((r) =>
    (r.entry.name + ' ' + (r.module?.title ?? '')).toLowerCase().includes(query)
  )
  const grouped = new Set(rows.map((r) => r.module?.id)).size > 1
  return (
    <div className="stage-list">
      {rows.length > 9 && (
        <input
          type="search"
          aria-label={t('stage.find')}
          placeholder={t('stage.find')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      {!results.length && <p role="status">{t('stage.none')}</p>}
      {results.map((r, i) => (
        <div key={r.key}>
          {grouped && (!i || r.module?.id !== results[i - 1].module?.id) && (
            <small>
              {r.module?.title || t('prepare.tasks')}
              {r.module &&
              rows.some((z) => r.module?.title === z.module?.title && z.module?.id !== r.module?.id)
                ? ' · #' + r.module.id.slice(0, 8)
                : ''}
            </small>
          )}
          <button
            type="button"
            aria-current={r.key === pick?.key ? 'step' : undefined}
            onClick={() => choose(r)}
          >
            <span>{String(r.index).padStart(2, '0')}</span>
            <b>{r.entry.name}</b>
            {r.key === pick?.key && <LuChevronRight size={16} />}
          </button>
        </div>
      ))}
    </div>
  )
}
