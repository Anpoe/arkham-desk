import { StageMenuItem } from './StageMenuItem'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LuGitBranch } from 'react-icons/lu'
import { client, type Schema } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { ghostBtn, goldBtn } from '../characters/characterStyles'
import { inputStyle } from './campaignEditorShared'
import type { Host, Source } from './stageModel'

const url = '/campaigns/{campaign_id}/hosting/episodes'
export default function EpisodePicker({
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
  const [busy, wait] = useState(false)
  const [view, set] = useState<Schema<'Episodes'>>()
  const [error, warn] = useState('')
  const [id, choose] = useState('')
  const [from, start] = useState(0)
  const [to, end] = useState(0)
  const [session, target] = useState('')
  const [legacy, accept] = useState(false)
  const [saved, mark] = useState('')
  const path = { campaign_id: data.campaign_id }
  const branch = view?.branches.find((x) => x.id === id)
  const [review, setReview] = useState(false)
  const [excluded, setExcluded] = useState<number[]>([])
  const range = branch?.lines.filter((x) => x.index >= from && x.index <= to && !x.adopted) ?? []
  const chosen = range.filter((x) => !excluded.includes(x.index))
  const content = chosen.map((l) => l.text).join('\n\n')
  const tooLong = [...content].length > 12000
  const before = data.records.filter((r) => r.session_id === session).length
  const unknown = chosen.some((x) => !x.known)
  const selected = data.sessions.find((x) => x.id === session)
  const stale = view && view.revision !== data.revision

  async function load() {
    wait(true)
    warn('')
    set(undefined)
    setReview(false)
    setExcluded([])
    choose('')
    start(0)
    end(0)
    accept(false)
    try {
      const fresh = await client.get(url, { path })
      if (
        fresh.actor !== data.actor ||
        fresh.generation !== data.generation ||
        fresh.campaign_id !== data.campaign_id
      )
        throw Error()
      set(fresh)
    } catch {
      warn(t('episodes.failed'))
    } finally {
      wait(false)
    }
  }
  async function save() {
    if (!view || !branch || !selected || !chosen.length || busy || stale || !review || tooLong) return
    const request_id = crypto.randomUUID()
    const body = {
      request_id,
      actor: view.actor,
      generation: view.generation,
      revision: view.revision,
      session,
      branch: id,
      version: branch.version,
      first: from,
      last: to,
      accept_legacy: legacy,
      indexes: chosen.map((l) => l.index),
    }
    wait(true)
    warn('')
    try {
      // Always resolve a lost response against the independent read before offering another draft.
      await client.post(url, { path, body }).catch(() => undefined)
      const result = await client.get('/campaigns/{campaign_id}/hosting', { path })
      const receipt = result.receipts.find(
        (x) => x.request_id === request_id && x.session_id === session
      )
      if (
        result.actor !== data.actor ||
        result.campaign_id !== data.campaign_id ||
        result.generation !== data.generation ||
        !receipt ||
        !result.records.some(
          (x) => x.id === receipt.record_id && x.session_id === session && x.body === content
        )
      )
        throw Error()
      mark(t('episodes.saved', { n: selected.number }))
      show(false)
    } catch {
      warn(t('episodes.failed'))
    } finally {
      try {
        await refresh()
      } finally {
        wait(false)
      }
    }
  }
  return (
    <>
      <StageMenuItem>
        <button
          type="button"
          className="stage-link"
          disabled={disabled && !open}
          onClick={(event) => {
            event.currentTarget.focus()
            show(true)
            mark('')
            target('')
            void load()
          }}
        >
          <LuGitBranch size={16} />
          {t('episodes.title')}
        </button>
      </StageMenuItem>
      {saved && <span role="status">{saved}</span>}
      {open &&
        createPortal(
          <CharacterDialog
            title={t('episodes.title')}
            maxWidth={600}
            onClose={busy ? undefined : () => show(false)}
            footer={
              selected && !!range.length ? (
                <>
                {review && (
                  <button type="button" style={ghostBtn} disabled={busy}
                    onClick={() => { setReview(false); setExcluded([]); accept(false) }}>
                    {t('episodes.back')}
                  </button>
                )}
                <button
                  type="button"
                  style={{
                    ...goldBtn,
                    whiteSpace: 'normal',
                    overflowWrap: 'anywhere',
                    minHeight: 44,
                  }}
                  onClick={() => review ? void save() : setReview(true)}
                  disabled={disabled || busy || !!error || stale || (review && (!chosen.length || tooLong || (unknown && !legacy)))}
                >
                  {review ? t('episodes.confirm', {
                    name: name + ' · ' + data.campaign_id.slice(-6),
                    n: selected.number,
                  }) : t('episodes.review')}
                </button>
                </>
              ) : undefined
            }
          >
            <div className="hosting-fields episode-content">
              {busy && <span role="status">{t('hosting.running')}</span>}
              {(error || stale) && (
                <div role="alert">
                  {error || t('episodes.failed')}
                  <button
                    className="stage-link"
                    disabled={busy}
                    onClick={() =>
                      void refresh()
                        .then(load)
                        .catch(() => warn(t('episodes.failed')))
                    }
                  >
                    {t('hosting.refresh')}
                  </button>
                </div>
              )}
              {review && branch && selected && (
                <div className="hosting-fields episode-review" key="preview">
                  <strong>{branch.title} · {branch.id.slice(-6)}</strong>
                  <span role="status">{t('episodes.diff', {
                    n: selected.number, before, after: before + Number(!!chosen.length), count: chosen.length,
                  })}</span>
                  <div className="episode-preview">
                    {range.map((line) => (
                      <label className="review-choice" key={line.index}>
                        <input type="checkbox" checked={!excluded.includes(line.index)} disabled={busy}
                          onChange={(event) => {
                            accept(false)
                            setExcluded(event.target.checked
                              ? excluded.filter((i) => i !== line.index)
                              : [...excluded, line.index])
                          }} />
                        <span><strong>{line.index} · {t(line.role === 'user' ? 'episodes.player' : 'episodes.narrator')}</strong> {line.text}</span>
                      </label>
                    ))}
                  </div>
                  {tooLong && <span role="alert">{t('episodes.tooLong')}</span>}
                  {unknown && (
                    <label className="review-choice">
                      <input type="checkbox" disabled={busy} checked={legacy}
                        onChange={(e) => accept(e.target.checked)} />
                      {t('episodes.legacy')}
                    </label>
                  )}
                </div>
              )}
              {!review && view && (
                <>
                  {modules.map((m) => (
                    <Link key={m.id} to={'/play?module=' + encodeURIComponent(m.id) + '&new=1'}>
                      {t('episodes.new')} · {m.title}
                    </Link>
                  ))}
                  {!view.branches.length && <p>{t('episodes.none')}</p>}
                  {!!view.branches.length && (
                    <label>
                      {t('episodes.branch')}
                      <select
                        style={inputStyle}
                        disabled={busy}
                        value={id}
                        onChange={(e) => {
                          choose(e.target.value)
                          start(0)
                          end(0)
                          accept(false)
                        }}
                      >
                        <option value="">{t('prepare.choose')}</option>
                        {view.branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {modules.find((m) => m.id === b.module)?.title} / {b.title} ·{' '}
                            {b.id.slice(-6)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {branch && (
                    <>
                      <Link to={'/play?session=' + encodeURIComponent(branch.id)}>
                        {t('episodes.open')}
                      </Link>
                      {!branch.lines.length && <p>{t('episodes.empty')}</p>}
                      {branch.lines.length > 0 && <span>{t('episodes.range')}</span>}
                      <div className="episode-lines">
                        {branch.lines.map((l) => (
                          <button
                            type="button"
                            key={l.index}
                            disabled={busy || l.adopted}
                            className="episode-row"
                            aria-pressed={l.index >= from && l.index <= to && !l.adopted}
                            onClick={() => {
                              accept(false)
                              if (!from || to !== from || l.index < from) {
                                start(l.index)
                                end(l.index)
                              } else end(l.index)
                            }}
                          >
                            <small>
                              {l.index} ·{' '}
                              {t(l.role === 'user' ? 'episodes.player' : 'episodes.narrator')}
                              {l.adopted ? ' · ' + t('episodes.used') : ''}
                            </small>
                            <span>{l.text}</span>
                          </button>
                        ))}
                      </div>
                      {!data.sessions.length && <span>{t('episodes.need')}</span>}
                      {!!chosen.length && !!data.sessions.length && (
                        <>
                          <label>
                            {t('episodes.target')}
                            <select
                              style={inputStyle}
                              disabled={busy}
                              value={session}
                              onChange={(e) => target(e.target.value)}
                            >
                              <option value="">{t('prepare.choose')}</option>
                              {data.sessions.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {t(s.ended ? 'hosting.review' : 'hosting.active', {
                                    n: s.number,
                                  })}
                                  {s.summary ? ' · ' + s.summary : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                          <strong>
                            {t(chosen.length === 1 ? 'episodes.single' : 'episodes.preview', {
                              n: chosen.length,
                            })}{' '}
                            · {from === to ? from : from + '–' + to}
                          </strong>
                        </>
                      )}
                    </>
                  )}
                  {view.history.map((h) => (
                    <details className="stage-fold" key={h.record}>
                      <summary>
                        {h.title} · {h.first}–{h.last} ·{' '}
                        {t('hosting.review', {
                          n: data.sessions.find((s) => s.id === h.session)?.number,
                        })}
                        {!h.available && t('episodes.missing')}
                      </summary>
                      <p>{data.records.find((r) => r.id === h.record)?.body}</p>
                    </details>
                  ))}
                </>
              )}
            </div>
          </CharacterDialog>,
          document.body
        )}
    </>
  )
}
