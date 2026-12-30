import { StageMenuItem } from './StageMenuItem'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LuPlug } from 'react-icons/lu'
import { client, type Schema } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { goldBtn, ghostBtn } from '../characters/characterStyles'
import { inputStyle } from './campaignEditorShared'
import type { Host, Scene } from './stageModel'
import Citation from './Citation'
import EventDetails from './EventDetails'
import type { Changes, Reference, Reversal } from './reviewTypes'
import ReversalList from './ReversalList'
import ReviewChanges from './ReviewChanges'
import CodexSessions from '../settings/CodexSessions'

const url = '/campaigns/{campaign_id}/hosting/connections'
const modes = ['read', 'draft', 'review'] as const
const permissions = [
  'wiki',
  'wiki_only',
  'sources',
  'rules',
  'organize',
  'tags',
  'prepare',
  'play',
  'original',
  'create',
  'memory',
  'combat',
  'cards',
  'branches',
] as const
type Capability = (typeof permissions)[number]
type Mode = (typeof modes)[number]
type Ref = { kind: 'card' | 'map' | 'module' | 'book'; title: string; id: string; system?: string }
type Draft = {
  request_id: string
  revision: number
  action: string
  body: string
  label: string
  plan: string
  page: number
  target?: string
  memories?: { text: string; kind: string; quote: string }[]
  selections: { purpose: string; original?: string }[]
}
type Panel = {
  name: string
  revision?: number
  actor: string
  generation: string
  enabled: boolean
  keys: {
    id: string
    mode: Mode
    expires: string
    branch?: string
    compare?: string
    capabilities: Capability[]
  }[]
  citations?: Reference[]
  drafts: {
    changes: Changes
    reason?: string
    refs: string[]
    impacts: { origin: string; effect: string; label: string; purpose: string }[]
    draft: Draft
    connection: string
    proof: string
    names: string[]
    can_apply: boolean
  }[]
  results: {
    request_id: string
    action: string
    status: string
    target?: string
    excerpt?: string
    correction?: string
    reversed?: unknown
    effect?: {
      cast?: { name: string; person: string }[]
      undid?: string
      events?: { text: string }[]
    }
  }[]
}

export default function ConnectionPanel({
  data,
  disabled,
  refresh,
  scenes = [],
  chooseScene,
}: {
  data: Host
  disabled: boolean
  refresh: () => Promise<void>
  scenes?: Scene[]
  chooseScene?: (s: Scene) => void
}) {
  const { t } = useTranslation()
  const tr = (k: string) => t('hostConnection.' + k)
  const action = (k: string) =>
    k === 'meet' ? t('hostRefs.meet') : tr(k === 'start' ? 'startAction' : k)
  const [manage, toggle] = useState(false)
  const [revoke, confirm] = useState('')
  const [inspect, expand] = useState('')
  const [open, show] = useState(false)
  const [busy, wait] = useState(false)
  const [error, warn] = useState(false)
  const [panel, set] = useState<Panel>()
  const [branches, list] = useState<Schema<'Episodes'>['branches']>([])
  const [branch, choose] = useState('')
  const [compare, compareWith] = useState('')
  const [mode, select] = useState<Mode>('read')
  const [caps, allow] = useState<Capability[]>([])
  const [omitted, omit] = useState<Record<string, number[]>>({})
  const [edited, edit] = useState<Record<string, string>>({})
  const [undo, preview] = useState<{ id: string; items: Reversal[]; proof: string }>()
  const [refs, options] = useState<Ref[]>()
  const [filter, search] = useState('')
  const [chosen, pick] = useState<Ref[]>([])
  const [secret, reveal] = useState('')
  const path = { campaign_id: data.campaign_id }
  const secondary = { ...ghostBtn, minHeight: 44 }
  const button = { ...goldBtn, whiteSpace: 'normal' as const, minHeight: 44 }
  async function run(op?: () => Promise<(next: Panel) => boolean>) {
    if (busy) return
    wait(true)
    warn(false)
    reveal('')
    try {
      const check = await op?.()
      const next = (await client.get(url, { path })) as unknown as Panel
      if (next.actor !== data.actor || next.generation !== data.generation) throw Error()
      set(next)
      if (!op && !next.drafts.length && !next.keys.length) toggle(true)
      if (check && !check(next)) warn(true)
      if (!op && next.enabled) {
        const episodes = await client
          .get('/campaigns/{campaign_id}/hosting/episodes', { path })
          .catch(() => null)
        list(
          episodes?.actor === data.actor && episodes.generation === data.generation
            ? episodes.branches
            : []
        )
      }
    } catch {
      set(undefined)
      warn(true)
      reveal('')
    } finally {
      wait(false)
      requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          document.querySelector<HTMLElement>('[role=dialog]:has(.connection-view)')?.focus()
      })
    }
  }
  async function lookup() {
    wait(true)
    try {
      options(
        (await client.get('/campaigns/{campaign_id}/hosting/connections/references', {
          path,
        })) as unknown as Ref[]
      )
    } catch {
      warn(true)
    } finally {
      wait(false)
    }
  }
  function grant() {
    void run(async () => {
      const key = (await client.post(url, {
        path,
        body: {
          actor: data.actor,
          generation: data.generation,
          mode,
          capabilities: caps,
          branch: branch || null,
          compare: branch && caps.includes('branches') ? compare || null : null,
          references: chosen.map(({ kind, id }) => ({ kind, id })),
        },
      })) as { key: string; id: string }
      return (next) => {
        if (!next.keys.some((x) => x.id === key.id)) return false
        pick([])
        options(undefined)
        reveal(key.key)
        return true
      }
    })
  }
  function reverse(request_id: string, proof?: string) {
    void run(async () => {
      const result = (await client
        .post('/campaigns/{campaign_id}/hosting/connections/undo', {
          path,
          body: { request_id, revision: data.revision, proof },
        })
        .catch(() => null)) as { proof?: string; items: Reversal[] } | null
      if (result?.proof) preview({ id: request_id, proof: result.proof, items: result.items })
      else {
        preview(undefined)
        await refresh()
      }
      return (next) =>
        !!result?.proof || !!next.results.find((x) => x.request_id === request_id)?.reversed
    })
  }
  function toggleSelection(id: string, index: number, checked: boolean) {
    const prev = omitted[id] ?? []
    omit({ ...omitted, [id]: checked ? prev.filter((x) => x !== index) : [...prev, index] })
  }
  function indices(d: Draft, changes: Changes) {
    const all =
      d.action === 'recap'
        ? (changes?.events?.map((e) => e.index) ?? [])
        : d.selections.map((_, i) => i)
    return all.filter((i) => !omitted[d.request_id]?.includes(i))
  }
  function decide(d: Draft, proof: string, approve: boolean, changes: Changes) {
    const request_id = d.request_id
    const selected =
      approve && ['cast', 'recap'].includes(d.action) ? indices(d, changes) : undefined
    const revisions =
      d.action === 'recap'
        ? selected?.flatMap((index) => {
            const text = edited[request_id + '/' + index]
            return text === undefined ? [] : [{ index, text }]
          })
        : undefined
    void run(async () => {
      await client
        .post('/campaigns/{campaign_id}/hosting/connections/decision', {
          path,
          body: {
            request_id,
            proof,
            approve,
            selected,
            revisions,
            correction: approve ? edited[request_id] : undefined,
          },
        })
        .catch(() => undefined)
      await refresh()
      return (next) =>
        next.results.some(
          (r) =>
            r.request_id === request_id &&
            (approve ? ['applied', 'partial'].includes(r.status) : r.status === 'rejected')
        )
    })
  }
  return (
    <>
      <StageMenuItem>
        <button
          className="stage-link"
          type="button"
          disabled={disabled && !open}
          onClick={(e) => {
            e.currentTarget.focus()
            show(true)
            toggle(false)
            confirm('')
            expand('')
            select('read')
            allow([])
            preview(undefined)
            choose('')
            compareWith('')
            pick([])
            options(undefined)
            search('')
            void run()
          }}
        >
          <LuPlug />
          {tr('title')}
        </button>
      </StageMenuItem>
      {open &&
        createPortal(
          <CharacterDialog
            maxWidth={590}
            title={tr('title')}
            onClose={
              busy
                ? undefined
                : () => {
                    show(false)
                    reveal('')
                    set(undefined)
                    list([])
                  }
            }
            footer={
              <button type="button" style={secondary} disabled={busy} onClick={() => void run()}>
                {tr('reload')}
              </button>
            }
          >
            <div className="episode-content connection-view" aria-busy={busy}>
              {error && <span role="alert">{tr('failed')}</span>}
              {panel && (
                <>
                  <strong>
                    {panel.name} · {data.campaign_id.slice(-6)}
                  </strong>
                  {panel.drafts.map(
                    ({
                      draft: d,
                      proof,
                      names,
                      impacts,
                      refs: pinned,
                      can_apply,
                      connection,
                      changes,
                      reason,
                    }) => (
                      <section key={d.request_id}>
                        <strong>
                          {action(d.action)} · {d.request_id.slice(-6)}
                        </strong>

                        {d.revision !== (panel.revision ?? data.revision) && (
                          <div role="alert">
                            {t('hostRefs.changed')} · {t('hostRefs.revision')} {d.revision} →{' '}
                            {panel.revision ?? data.revision}
                          </div>
                        )}
                        {names.map((n, i) => (
                          <div key={i}>{n}</div>
                        ))}
                        {changes && <ReviewChanges changes={changes} />}
                        {d.action === 'recap' &&
                          !changes?.events?.length &&
                          d.memories?.map((e, i) => (
                            <div key={i}>
                              {tr(e.kind)} · {e.text}
                              <br />
                              <q>{e.quote}</q>
                            </div>
                          ))}
                        {changes?.events?.map((e) => {
                          const key = d.request_id + '/' + e.index
                          const included = !omitted[d.request_id]?.includes(e.index)
                          return (
                            <div key={e.id} className="review-event">
                              <label className="review-choice">
                                {can_apply && (
                                  <input
                                    type="checkbox"
                                    disabled={busy}
                                    checked={included}
                                    onChange={(ev) =>
                                      toggleSelection(d.request_id, e.index, ev.target.checked)
                                    }
                                  />
                                )}
                                <span>
                                  <strong>
                                    {e.index + 1} · {tr(e.kind)}
                                  </strong>{' '}
                                  · {e.text}
                                </span>
                              </label>
                              <EventDetails entry={e} />
                              {can_apply &&
                                included &&
                                (edited[key] === undefined ? (
                                  <button
                                    type="button"
                                    className="connection-toggle"
                                    onClick={() => edit({ ...edited, [key]: e.text })}
                                  >
                                    {tr('correct')}
                                  </button>
                                ) : (
                                  <label>
                                    {tr('savedAs')}
                                    <textarea
                                      rows={2}
                                      maxLength={400}
                                      value={edited[key]}
                                      disabled={busy}
                                      style={inputStyle}
                                      onChange={(ev) => edit({ ...edited, [key]: ev.target.value })}
                                    />
                                  </label>
                                ))}
                            </div>
                          )
                        })}
                        {d.action === 'book' && <span>p. {d.page}</span>}
                        {[changes?.name === d.label ? '' : d.label, d.body, d.plan]
                          .filter(Boolean)
                          .map((v, i) => (
                            <div key={i} style={{ whiteSpace: 'pre-wrap' }}>
                              {v}
                            </div>
                          ))}
                        {!can_apply &&
                          Object.entries(edited)
                            .filter(
                              ([id]) => id === d.request_id || id.startsWith(d.request_id + '/')
                            )
                            .map(([id, body]) => (
                              <div key={id} className="review-before">
                                {tr('localEdit')} · {body}
                              </div>
                            ))}
                        {can_apply &&
                          [
                            'prepare_note',
                            'revise_note',
                            'note',
                            'append',
                            'task',
                            'attitude',
                            'purpose',
                          ].includes(d.action) && (
                            <>
                              {edited[d.request_id] === undefined ? (
                                <button
                                  type="button"
                                  className="connection-toggle"
                                  onClick={() => edit({ ...edited, [d.request_id]: d.body })}
                                >
                                  {tr('correct')}
                                </button>
                              ) : (
                                <label>
                                  {tr('correct')}
                                  <textarea
                                    style={inputStyle}
                                    rows={3}
                                    disabled={busy}
                                    value={edited[d.request_id]}
                                    maxLength={12000}
                                    onChange={(e) =>
                                      edit({ ...edited, [d.request_id]: e.target.value })
                                    }
                                  />
                                </label>
                              )}
                            </>
                          )}
                        {d.action === 'focus' && !d.target && <span>{t('hostEffect.clear')}</span>}
                        {impacts.map((x, i) => (
                          <label key={i} className="review-choice">
                            {can_apply && (
                              <input
                                type="checkbox"
                                disabled={busy}
                                checked={!omitted[d.request_id]?.includes(i)}
                                onChange={(e) => toggleSelection(d.request_id, i, e.target.checked)}
                              />
                            )}
                            <span>
                              <strong>{x.label}</strong> · {t('hostEffect.' + x.origin)} ·{' '}
                              {t('hostEffect.' + x.effect)}
                              {x.purpose && (
                                <span style={{ display: 'block', whiteSpace: 'pre-wrap' }}>
                                  {x.purpose}
                                </span>
                              )}
                            </span>
                          </label>
                        ))}
                        {!!pinned.length && (
                          <div>
                            {t('hostReview.refs')} · {pinned.join(' / ')}
                          </div>
                        )}
                        {can_apply && (
                          <span>
                            {t(
                              d.action === 'create'
                                ? 'hostReview.create'
                                : d.action === 'cast'
                                  ? 'hostReview.cast'
                                  : 'hostReview.write'
                            )}
                          </span>
                        )}
                        <button
                          type="button"
                          className="connection-toggle"
                          aria-expanded={inspect === d.request_id}
                          onClick={() => expand(inspect === d.request_id ? '' : d.request_id)}
                        >
                          {t('hostReview.details')}
                        </button>
                        <div
                          className="connection-fold"
                          inert={inspect !== d.request_id}
                          aria-hidden={inspect !== d.request_id}
                        >
                          <div>
                            {panel.name} · {data.campaign_id}
                            <br />v{d.revision} · {d.request_id}
                            <br />
                            {connection}
                            <br />
                            {d.target}
                          </div>
                        </div>
                        {!can_apply && <span>{tr(reason ?? 'blocked')}</span>}
                        <div className="connection-controls">
                          <button
                            type="button"
                            style={secondary}
                            disabled={busy || changes?.recover}
                            onClick={() => decide(d, proof, false, changes)}
                          >
                            {tr('reject')}
                          </button>
                          {can_apply && (
                            <button
                              type="button"
                              style={button}
                              disabled={
                                busy ||
                                disabled ||
                                (['recap', 'cast'].includes(d.action) &&
                                  !indices(d, changes).length) ||
                                (d.action === 'recap' &&
                                  indices(d, changes).some(
                                    (i) => edited[d.request_id + '/' + i]?.trim() === ''
                                  ))
                              }
                              onClick={() => decide(d, proof, true, changes)}
                            >
                              {tr('approve')}{' '}
                              {['recap', 'cast'].includes(d.action) &&
                                '· ' + indices(d, changes).length}
                            </button>
                          )}
                        </div>
                      </section>
                    )
                  )}
                  {!!panel.citations?.length && (
                    <section>
                      <strong>{tr('citations')}</strong>
                      {panel.citations.map((x, i) => (
                        <Citation key={i} value={x} />
                      ))}
                    </section>
                  )}
                  {panel.results.length > 0 && (
                    <section role="status">
                      <strong>{tr('history')}</strong>
                      {panel.results.map((r) => (
                        <div key={r.request_id}>
                          {tr(r.status)} · {action(r.action)} · {r.request_id.slice(-6)}
                          <button
                            type="button"
                            className="connection-toggle"
                            aria-expanded={inspect === r.request_id}
                            onClick={() => expand(inspect === r.request_id ? '' : r.request_id)}
                          >
                            {t('hostReview.details')}
                          </button>
                          <div
                            className="connection-fold"
                            inert={inspect !== r.request_id}
                            aria-hidden={inspect !== r.request_id}
                          >
                            <div>
                              <div>{r.request_id}</div>
                              {r.excerpt && <div>{r.excerpt}</div>}
                              {r.correction && (
                                <div>
                                  {tr('correct')} · {r.correction}
                                </div>
                              )}
                              {r.effect?.cast?.map((x) => (
                                <div key={x.person}>
                                  {x.name} · {x.person.slice(-6)}
                                </div>
                              ))}
                              {r.effect?.events?.map((x, i) => (
                                <div key={i}>{x.text}</div>
                              ))}
                              {r.effect?.cast &&
                                chooseScene &&
                                scenes
                                  .filter((x) => x.local === r.target)
                                  .map((x) => (
                                    <button
                                      type="button"
                                      key={x.key}
                                      disabled={busy || disabled}
                                      className="stage-link"
                                      onClick={() => {
                                        show(false)
                                        reveal('')
                                        set(undefined)
                                        chooseScene(x)
                                      }}
                                    >
                                      {tr('locate')} · {x.entry.name}
                                    </button>
                                  ))}
                            </div>
                          </div>
                          {!!r.effect?.cast &&
                            (!r.reversed &&
                            !panel.results.some((x) => x.effect?.undid === r.request_id) ? (
                              <>
                                <button
                                  type="button"
                                  className="connection-toggle"
                                  aria-expanded={undo?.id === r.request_id}
                                  disabled={busy}
                                  onClick={() =>
                                    undo?.id === r.request_id
                                      ? preview(undefined)
                                      : reverse(r.request_id)
                                  }
                                >
                                  {tr('undo_cast')}
                                </button>
                                <div
                                  className="connection-fold"
                                  inert={undo?.id !== r.request_id}
                                  aria-hidden={undo?.id !== r.request_id}
                                >
                                  <div>
                                    {undo?.id === r.request_id && (
                                      <>
                                        <ReversalList rows={undo.items} />
                                        <button
                                          type="button"
                                          style={button}
                                          disabled={busy || disabled}
                                          onClick={() => reverse(r.request_id, undo.proof)}
                                        >
                                          {tr('confirmUndo')}
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </>
                            ) : (
                              <span> · {tr('reversed')}</span>
                            ))}
                        </div>
                      ))}
                    </section>
                  )}
                  <CodexSessions campaign={{ id: data.campaign_id, name: panel.name }} />
                  {!panel.enabled ? (
                    <Link to="/settings/connections#personal-host">{tr('offline')}</Link>
                  ) : (
                    <>
                      <button
                        className="connection-toggle"
                        type="button"
                        aria-expanded={manage}
                        onClick={() => {
                          toggle(!manage)
                          confirm('')
                          reveal('')
                        }}
                      >
                        {t('hostReview.manage')} · {panel.keys.length}
                      </button>
                      <div className="connection-fold" inert={!manage} aria-hidden={!manage}>
                        <div>
                          {panel.keys.map((k) => (
                            <div className="connection-controls" key={k.id}>
                              <span>
                                {tr(k.mode)} · {k.id.slice(-6)}{' '}
                                {k.branch ? ' / ' + k.branch.slice(-6) : ''}
                                {k.compare ? ' ↔ ' + k.compare.slice(-6) : ''}
                                <br />
                                {tr('expires')} {new Date(k.expires).toLocaleString()}
                                {!!k.capabilities?.length && (
                                  <span> · {k.capabilities.map(tr).join(' / ')}</span>
                                )}
                              </span>
                              <button
                                style={secondary}
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (revoke !== k.id) {
                                    confirm(k.id)
                                    return
                                  }
                                  confirm('')
                                  void run(async () => {
                                    await client
                                      .delete(
                                        '/campaigns/{campaign_id}/hosting/connections/{key_id}',
                                        {
                                          path: { ...path, key_id: k.id },
                                        }
                                      )
                                      .catch(() => undefined)
                                    return (next) => !next.keys.some((x) => x.id === k.id)
                                  })
                                }}
                              >
                                {revoke === k.id ? t('hostReview.revoke') : tr('revoke')}
                              </button>
                              {revoke === k.id && (
                                <button type="button" style={secondary} onClick={() => confirm('')}>
                                  {t('hostReview.cancel')}
                                </button>
                              )}
                            </div>
                          ))}
                          {secret ? (
                            <label>
                              {tr('secret')}
                              <input
                                style={{ ...inputStyle, width: '100%' }}
                                readOnly
                                autoFocus
                                value={secret}
                                onFocus={(e) => e.currentTarget.select()}
                              />
                            </label>
                          ) : (
                            <section>
                              <div>{tr('scope')}</div>
                              <label>
                                {tr('mode')}
                                <select
                                  style={inputStyle}
                                  disabled={busy}
                                  value={mode}
                                  onChange={(e) => {
                                    select(e.target.value as Mode)
                                    allow([])
                                    compareWith('')
                                  }}
                                >
                                  {modes.map((m) => (
                                    <option key={m} value={m}>
                                      {tr(m)}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {mode !== 'read' && <span>{tr('limit')}</span>}
                              <div className="review-grants">
                                {permissions
                                  .filter(
                                    (k) =>
                                      mode !== 'read' ||
                                      [
                                        'wiki',
                                        'rules',
                                        'sources',
                                        'cards',
                                        'memory',
                                        'combat',
                                        'branches',
                                      ].includes(k)
                                  )
                                  .map((k) => (
                                    <label key={k} className="review-choice">
                                      <input
                                        type="checkbox"
                                        checked={caps.includes(k)}
                                        disabled={busy}
                                        onChange={(e) => {
                                          if (k === 'branches' || k === 'wiki_only') compareWith('')
                                          allow(
                                            e.target.checked
                                              ? k === 'wiki_only'
                                                ? [k]
                                                : [...caps.filter((x) => x !== 'wiki_only'), k]
                                              : caps.filter((x) => x !== k)
                                          )
                                        }}
                                      />
                                      {tr(
                                        mode === 'read' && k === 'cards'
                                          ? 'cardRead'
                                          : mode === 'read' && k === 'branches'
                                            ? 'branchRead'
                                            : k
                                      )}
                                    </label>
                                  ))}
                              </div>
                              {!!branches.length && (
                                <label>
                                  {tr('branch')}
                                  <select
                                    style={inputStyle}
                                    disabled={busy}
                                    value={branch}
                                    onChange={(e) => {
                                      choose(e.target.value)
                                      compareWith('')
                                    }}
                                  >
                                    <option value="">{tr('none')}</option>
                                    {branches.map((b) => (
                                      <option value={b.id} key={b.id}>
                                        {b.title} · {b.id.slice(-6)}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                              {branch && caps.includes('branches') && branches.length > 1 && (
                                <label>
                                  {tr('compare')}
                                  <select
                                    style={inputStyle}
                                    disabled={busy}
                                    value={compare}
                                    onChange={(e) => compareWith(e.target.value)}
                                  >
                                    <option value="">{tr('none')}</option>
                                    {branches
                                      .filter((x) => x.id !== branch)
                                      .map((x) => (
                                        <option key={x.id} value={x.id}>
                                          {x.title} · {x.id.slice(-6)}
                                        </option>
                                      ))}
                                  </select>
                                </label>
                              )}
                              {refs === undefined ? (
                                <button
                                  type="button"
                                  style={secondary}
                                  disabled={busy}
                                  onClick={() => void lookup()}
                                >
                                  {t('hostRefs.title')}
                                </button>
                              ) : (
                                <>
                                  <span>{t('hostEffect.scope')}</span>
                                  <input
                                    type="search"
                                    aria-label={t('hostRefs.find')}
                                    placeholder={t('hostRefs.find')}
                                    style={inputStyle}
                                    value={filter}
                                    onChange={(e) => search(e.target.value)}
                                  />
                                  <div style={{ maxHeight: 186, overflowY: 'auto' }}>
                                    {!refs.length && t('hostRefs.empty')}
                                    {refs
                                      .filter((r) =>
                                        r.title.toLowerCase().includes(filter.toLowerCase())
                                      )
                                      .map((r) => (
                                        <label
                                          key={r.kind + r.id}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 8,
                                            minHeight: 44,
                                          }}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={chosen.includes(r)}
                                            disabled={
                                              busy || (!chosen.includes(r) && chosen.length >= 12)
                                            }
                                            onChange={(e) =>
                                              pick(
                                                e.target.checked
                                                  ? [...chosen, r]
                                                  : chosen.filter((x) => x !== r)
                                              )
                                            }
                                          />
                                          {t(
                                            (r.kind === 'module' || r.kind === 'book'
                                              ? 'hostEffect.'
                                              : 'hostRefs.') + r.kind
                                          )}{' '}
                                          · {r.title} · {r.id.slice(-6)}
                                        </label>
                                      ))}
                                  </div>
                                  {chosen.length > 0 && (
                                    <span>
                                      {chosen
                                        .map((r) => r.title + ' · ' + r.id.slice(-6))
                                        .join(' / ')}
                                    </span>
                                  )}
                                </>
                              )}
                              <button type="button" disabled={busy} style={button} onClick={grant}>
                                {tr('grant')}
                              </button>
                            </section>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </CharacterDialog>,
          document.body
        )}
    </>
  )
}
