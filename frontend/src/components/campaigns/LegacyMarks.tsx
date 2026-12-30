import { StageMenuItem } from './StageMenuItem'
import { LuBookmark } from 'react-icons/lu'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { client, type Schema } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { goldBtn, ghostBtn } from '../characters/characterStyles'
import { inputStyle } from './campaignEditorShared'
import type { Host, Source } from './stageModel'

const url = '/campaigns/{campaign_id}/hosting/markers'
function local(m: Source | undefined) {
  if (!m) return { entries: [], unknown: false, blocked: false }
  try {
    const flags = JSON.parse(localStorage.getItem('arkham:scene-progress:' + m.id) ?? '{}') as {
      doneScenes?: string[]
      triggeredEvents?: string[]
    }
    const scenes = new Set(flags.doneScenes),
      events = new Set(flags.triggeredEvents)
    const entries = m.entries.filter(
      (e) =>
        e.name.trim() &&
        ((e.kind === '场景' && scenes.has(e.id)) || (e.kind === '事件' && events.has(e.id)))
    )
    return { entries, unknown: scenes.size + events.size !== entries.length, blocked: false }
  } catch {
    return { entries: [], unknown: false, blocked: true }
  }
}

export default function LegacyMarks({
  data,
  name,
  modules,
  disabled,
  refresh,
}: {
  data: Host
  name: string
  modules: Source[]
  disabled: boolean
  refresh: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [open, show] = useState(false)
  const [history, set] = useState<Schema<'History'>>()
  const [id, select] = useState('')
  const [picked, pick] = useState<string[]>([])
  const [busy, wait] = useState(false)
  const [notice, tell] = useState('')
  const module = modules.find((m) => m.id === id)
  const digest = data.sources.find((x) => x.module_id === id)?.digest
  const { entries, unknown, blocked } = open ? local(module) : local(undefined)
  const fresh = entries.filter(
    (e) => !history?.markers.some((x) => x.module === id && x.entry === e.id)
  )
  const path = { campaign_id: data.campaign_id }
  async function load(save = false) {
    wait(true)
    tell('')
    try {
      if (save && digest && picked.length) {
        if (picked.some((k) => !fresh.some((e) => e.id === k))) throw Error()
        await client
          .post(url, {
            path,
            body: {
              actor: data.actor,
              generation: data.generation,
              revision: data.revision,
              request_id: crypto.randomUUID(),
              digest,
              module: id,
              entries: picked,
            },
          })
          .catch(() => undefined)
      }
      const result = await client.get(url, { path })
      if (
        result.actor !== data.actor ||
        result.campaign_id !== data.campaign_id ||
        result.generation !== data.generation
      )
        throw Error()
      set(result)
      if (save) {
        await refresh()
        if (
          !picked.every((k) =>
            result.markers.some((x) => x.module === id && x.entry === k && x.digest === digest)
          )
        )
          throw Error()
        tell(t('oldFlags.verified'))
        pick([])
      }
    } catch {
      tell(t('episodes.failed'))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <StageMenuItem>
        <button
          type="button"
          className="stage-link"
          disabled={!open && disabled}
          onClick={(event) => {
            event.currentTarget.focus()
            show(true)
            select(modules[0]?.id ?? '')
            pick([])
            set(undefined)
            void load()
          }}
        >
          <LuBookmark size={16} />
          {t('oldFlags.title')}
        </button>
      </StageMenuItem>
      {open &&
        createPortal(
          <CharacterDialog
            title={t('oldFlags.title')}
            onClose={busy ? undefined : () => show(false)}
            maxWidth={520}
            footer={
              picked.length ? (
                <button
                  style={{ ...goldBtn, minHeight: 44 }}
                  disabled={
                    busy || disabled || !digest || history?.revision !== data.revision || blocked
                  }
                  onClick={() => void load(true)}
                >
                  {t('oldFlags.confirm')} · {picked.length}
                </button>
              ) : undefined
            }
          >
            <div className="episode-content connection-view">
              <strong>
                {name} · {data.campaign_id.slice(-6)}
              </strong>
              {notice && <span role="status">{notice}</span>}
              {history && (
                <>
                  {!!modules.length && (
                    <label>
                      {t('oldFlags.source')}
                      <select
                        style={inputStyle}
                        disabled={busy}
                        value={id}
                        onChange={(e) => {
                          select(e.target.value)
                          pick([])
                          tell('')
                        }}
                      >
                        {modules.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.title} · {m.id.slice(-6)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {blocked && <span role="alert">{t('oldFlags.blocked')}</span>}
                  {unknown && <span role="alert">{t('oldFlags.unknown')}</span>}
                  {!entries.length && !blocked && !unknown && <span>{t('oldFlags.none')}</span>}
                  {fresh.map((e) => (
                    <label
                      key={e.id}
                      style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}
                    >
                      <input
                        type="checkbox"
                        disabled={busy || (picked.length >= 500 && !picked.includes(e.id))}
                        checked={picked.includes(e.id)}
                        onChange={(ev) =>
                          pick(
                            ev.target.checked ? [...picked, e.id] : picked.filter((k) => k !== e.id)
                          )
                        }
                      />
                      {t(e.kind === '事件' ? 'oldFlags.event' : 'oldFlags.scene')} · {e.name} ·{' '}
                      {e.id.slice(-6)}
                    </label>
                  ))}
                  {!!history.markers.length && (
                    <section>
                      <strong>{t('oldFlags.saved')}</strong>
                      {history.markers.map((x) => (
                        <div key={JSON.stringify([x.module, x.entry])}>
                          {x.title} / {x.name} · {x.entry.slice(-6)}{' '}
                          {!modules.some(
                            (m) =>
                              m.id === x.module &&
                              data.sources.some(
                                (s) => s.module_id === x.module && s.digest === x.digest
                              )
                          ) && t('oldFlags.changed')}
                        </div>
                      ))}
                    </section>
                  )}
                </>
              )}
              {(!history || history.revision !== data.revision) && !busy && (
                <button style={ghostBtn} onClick={() => void refresh().then(() => load())}>
                  {t('hosting.refresh')}
                </button>
              )}
            </div>
          </CharacterDialog>,
          document.body
        )}
    </>
  )
}
