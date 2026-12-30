import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import Citation from './Citation'
import EventDetails from './EventDetails'
import type { EventEntry, Reference } from './reviewTypes'
import { inputStyle } from './campaignEditorShared'
import { readChanges } from './fieldState'
import type { Host } from './stageModel'

export default function CampaignHistory({
  data,
  scene,
  sceneKey,
}: {
  data: Host
  scene?: string
  sceneKey?: string
}) {
  const { t } = useTranslation()
  const [open, toggle] = useState(false)
  const [query, search] = useState('')
  const [local, limit] = useState(false)
  const tr = (k: string) => t('hostConnection.' + k)
  const events = (data.memories ?? []) as unknown as EventEntry[]
  const sources = (data.citations ?? []) as unknown as Reference[]
  const records = data.records ?? []
  if (!events.length && !sources.length && !records.length) return null
  const matches = (parts: (string | undefined)[]) =>
    parts.join(' ').toLowerCase().includes(query.trim().toLowerCase())
  const { cancelled } = readChanges(records)
  const numbers = new Map((data.sessions ?? []).map((s) => [s.id, s.number]))
  const here = !!(scene || sceneKey) && local
  const log = open
    ? records
        .filter(
          (r) =>
            (!here ||
              r.change?.scene_key === sceneKey ||
              (scene && r.change?.scene_key === scene)) &&
            matches([
              r.body,
              r.change?.name,
              r.change?.result,
              r.change?.detail,
              r.change?.scene_name,
              '#' + numbers.get(r.session_id),
            ])
        )
        .reverse()
    : []
  const visible = events
    .filter(
      (e) =>
        (!here || (!!scene && e.scene === scene)) &&
        matches([
          e.id,
          '#' + e.session_number,
          e.text,
          tr(e.kind),
          e.time,
          e.quote,
          e.source,
          e.item,
          e.place_name,
          e.scene_name,
          ...e.names,
          ...e.known_names,
        ])
    )
    .reverse()
  const filtered = sources.filter(
    (x) =>
      (!here || (!!scene && x.target === scene)) &&
      matches([x.name, x.quote, x.purpose, x.target, x.target_name])
  )
  return (
    <div className="campaign-history">
      <button
        type="button"
        className="connection-toggle"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        {tr('journal')} · {events.length + sources.length + records.length}
      </button>
      <div className="connection-fold" inert={!open} aria-hidden={!open}>
        <div>
          <input
            type="search"
            style={inputStyle}
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder={tr('findMemory')}
            aria-label={tr('findMemory')}
          />
          {(scene || sceneKey) && (
            <label className="review-choice">
              <input type="checkbox" checked={local} onChange={(e) => limit(e.target.checked)} />
              {tr('inScene')}
            </label>
          )}
          <div role="status">
            {visible.length + filtered.length + log.length
              ? tr('matched') + ' · ' + (visible.length + filtered.length + log.length)
              : tr('noRecord')}
          </div>
          {log.map((r) => (
            <article key={r.id}>
              <strong>
                {t('desk.rawLog')} · #{numbers.get(r.session_id)}{' '}
                {cancelled.has(r.id) && t('desk.undone')}
              </strong>
              <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.body}</div>
            </article>
          ))}
          {filtered.map((x, i) => (
            <article key={i}>
              <Citation value={x} />
            </article>
          ))}
          {visible.map((e) => (
            <article key={e.id}>
              <strong>
                {tr(e.kind)} · {e.id.slice(-6)}
                {e.reversed
                  ? ' · ' + tr('reversed')
                  : e.superseded_by
                    ? ' · ' + tr('replaced')
                    : ''}
              </strong>
              <div>{e.text}</div>
              <EventDetails entry={e} />
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}
