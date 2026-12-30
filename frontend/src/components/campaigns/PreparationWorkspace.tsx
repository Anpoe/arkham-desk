import { names } from './PreparationNames'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Schema } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { cancelBtn, submitBtn } from './campaignEditorShared'
import {
  dirty as hasInput,
  scope,
  pending,
  drafts,
  read,
  send,
  verify,
  type Pending,
  type View,
  type Command,
  type Draft,
  type Receipt,
} from './PreparationActions'
import PreparationReferences from './PreparationReferences'
import PreparationFields from './PreparationFields'

export type PrepTarget = { kind: 'scene' | 'people'; id?: string }
export type Props = {
  initial?: PrepTarget
  onSaved?: (from: number, to: number) => void
  host: Schema<'PlayView'>
  locked: boolean
  refresh: () => Promise<void>
}
export default function Workspace({
  host,
  initial,
  onSaved,
  locked,
  title,
  close,
}: Props & { title: string; close: () => void }) {
  const { t } = useTranslation()
  const key = scope(host)
  const cid = host.campaign_id
  const [v, setView] = useState<View>()
  const [busy, setBusy] = useState(true)
  const [error, fail] = useState('')
  const [message, notify] = useState('')
  const [retry, allow] = useState<Pending>()
  const [waiting, hold] = useState<Pending>()
  const [draft, setDraft] = useState<Draft>({ revision: host.revision })
  const [restored, reopen] = useState(0)
  const [slot, choose] = useState(() => key + 'draft:' + crypto.randomUUID())
  const [others, offer] = useState<ReturnType<typeof drafts>>([])
  const [unsafe, warn] = useState(false)
  const [preview, previewAt] = useState('')
  const running = useRef(false)
  const status = useRef<HTMLDivElement>(null)
  const active = useRef(false)
  function store(next: Draft, id = slot) {
    setDraft(next)
    try {
      if (hasInput(next)) {
        // Another window may have opened this draft. Fork on the next edit.
        if (hasInput(draft) && !localStorage.getItem(id)) {
          id = key + 'draft:' + crypto.randomUUID()
          choose(id)
        }
        localStorage.setItem(id, JSON.stringify(next))
      } else localStorage.removeItem(id)
      warn(false)
    } catch {
      warn(true)
    }
  }
  function list() {
    offer(drafts(key).filter((d) => d.id !== slot))
  }
  function check(fresh: View) {
    if (scope(fresh) !== key) {
      setView(undefined)
      throw Error('changed')
    }
    setView(fresh)
  }
  async function sync(cmd?: Command, again?: Pending) {
    if (running.current) return
    running.current = true
    setBusy(true)
    fail('')
    notify('')
    allow(undefined)
    let item: Pending | undefined
    try {
      item = pending(key)
      hold(item)
      if (
        again &&
        (locked || !v?.writable || !item || JSON.stringify(again) !== JSON.stringify(item))
      )
        throw Error('changed')
      if (cmd && !item && v && v.writable && !locked && !unsafe) {
        const body = {
          ...cmd,
          actor: v.actor,
          generation: v.generation,
          revision: v.revision,
          request_id: crypto.randomUUID(),
        }
        item = { body, draftKey: slot, raw: localStorage.getItem(slot) }
        localStorage.setItem(key + 'pending:' + body.request_id, JSON.stringify(item))
        hold(item)
      } else if (cmd && !again) throw Error('changed')
      let receipt: Receipt | null = null
      let retryable = false
      if (item) {
        const body = item.body
        if (body.actor !== host.actor || body.generation !== host.generation) throw Error('changed')
        if (again) {
          const result = await verify(cid, body)
          receipt = result.receipt
          if (!receipt) {
            const current = await read(cid)
            check(current)
            if (
              !active.current ||
              !current.writable ||
              !result.retryable ||
              current.revision !== body.revision ||
              pending(key)?.body.request_id !== body.request_id
            )
              throw Error('changed')
          }
        }
        if (!receipt && (cmd || again)) {
          try {
            receipt = await send(cid, body)
          } catch (e) {
            const code = (e as { status?: number }).status
            if (code && [401, 403, 404, 409, 410, 422].includes(code)) {
              localStorage.removeItem(key + 'pending:' + body.request_id)
              hold(undefined)
              if ([401, 403, 404].includes(code)) setView(undefined)
              else check(await read(cid))
              fail(code === 409 ? 'prepare.changed' : 'prepare.rejected')
              list()
              return
            }
          }
        }
        if (!receipt) {
          const result = await verify(cid, body)
          receipt = result.receipt
          retryable = result.retryable
        }
      }
      const fresh = await read(cid)
      if (!active.current) return
      check(fresh)
      if (!v) {
        let choice = fresh.focus || ''
        try {
          const last = JSON.parse(sessionStorage.getItem(key + 'preview') || 'null')
          sessionStorage.removeItem(key + 'preview')
          if (
            last &&
            last.focus === fresh.focus &&
            fresh.objects.some((o) => o.id === last.id && o.kind !== 'person')
          )
            choice = last.id
        } catch {
          /* Preview is optional. */
        }
        previewAt(
          initial?.kind === 'scene' &&
            initial.id &&
            fresh.objects.some((o) => o.id === initial.id && o.kind !== 'person')
            ? initial.id
            : choice
        )
      }
      if (!item) {
        list()
        return
      }
      const { body, draftKey, raw } = item
      if (!receipt) {
        if (!retryable && fresh.revision > body.revision) {
          // The old revision is fenced. Keep the draft and require review.
          localStorage.removeItem(key + 'pending:' + body.request_id)
          hold(pending(key))
          list()
          fail('prepare.changed')
          return
        }
        if (retryable && body.revision === fresh.revision && fresh.writable && !locked) allow(item)
        fail('prepare.unknown')
        list()
        return
      }
      if (
        receipt.request_id !== body.request_id ||
        receipt.action !== body.action ||
        receipt.revision > fresh.revision
      )
        throw Error('receipt')
      if (
        cmd &&
        draftKey === slot &&
        receipt.revision === fresh.revision &&
        body.revision + 1 === fresh.revision
      )
        onSaved?.(body.revision, fresh.revision)
      if (raw && localStorage.getItem(draftKey) === raw) {
        const rest: Draft = JSON.parse(raw)
        if (body.action === 'person') delete rest.personName
        if (body.action === 'cast') {
          delete rest.picks
          delete rest.scene
        }
        if (body.action === 'attitude') {
          delete rest.attitude
          delete rest.person
        }
        if (body.action === 'note') {
          delete rest.note
          delete rest.target
          delete rest.text
        }
        if (body.action === 'place' || body.action === 'scene') {
          delete rest.label
          delete rest.parent
          delete rest.kind
        }
        if (rest.revision === body.revision && fresh.revision === body.revision + 1)
          rest.revision = fresh.revision
        if (draftKey === slot) store(rest)
        else if (hasInput(rest)) localStorage.setItem(draftKey, JSON.stringify(rest))
        else localStorage.removeItem(draftKey)
      }
      localStorage.removeItem(key + 'pending:' + body.request_id)
      hold(pending(key))
      if (['place', 'scene'].includes(body.action)) previewAt(receipt.ids[0] || '')
      const label = names(fresh.objects)
      const target = ['place', 'scene', 'person'].includes(body.action)
        ? receipt.ids[0]
        : body.target
      const result =
        body.action === 'cast'
          ? t('prepare.result', { people: receipt.created, count: receipt.added })
          : t('hosting.saved')
      notify([result, label(target), label(body.person)].filter(Boolean).join(' · '))
      list()
    } catch (e) {
      if ([401, 403, 404].includes((e as { status?: number }).status || 0)) setView(undefined)
      fail(item ? 'prepare.unknown' : 'prepare.failed')
    } finally {
      running.current = false
      setBusy(false)
      if ((cmd || again || document.activeElement === document.body) && active.current)
        status.current?.focus()
    }
  }
  useEffect(() => {
    active.current = true
    void sync()
    return () => {
      active.current = false
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (restored) {
      status.current?.parentElement
        ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?.focus()
    }
  }, [restored])
  const dirty = hasInput(draft)
  const stale = v && dirty && draft.revision !== v.revision
  return (
    <CharacterDialog maxWidth={940} title={title} onClose={unsafe ? undefined : close}>
      {(exit) => (
        <div className="hosting-fields prep-work">
          <div ref={status} tabIndex={-1} className="hosting-actions prep-status">
            <span role="status">{busy ? t('hosting.running') : message}</span>
            {unsafe && <span role="alert">{t('hosting.localError')}</span>}
            {unsafe && (
              <button style={cancelBtn} onClick={() => store(draft)}>
                {t('hosting.retry')}
              </button>
            )}
            {v && waiting && !busy && (
              <span>
                {t('prepare.request', {
                  id: waiting.body.request_id.slice(0, 8),
                  n: waiting.body.revision,
                })}{' '}
                ·{' '}
                {waiting.body.body ||
                  waiting.body.label ||
                  names(v.objects)(waiting.body.target) ||
                  waiting.body.source?.entry_id}
              </span>
            )}
            {error && <span role="alert">{t(error)}</span>}
            {!busy && (error || waiting || !v) && (
              <button style={cancelBtn} disabled={unsafe} onClick={() => void sync()}>
                {t(waiting ? 'prepare.verify' : 'hosting.refresh')}
              </button>
            )}
            {retry && !locked && v?.writable && (
              <button style={submitBtn} onClick={() => void sync(undefined, retry)}>
                {t('hosting.retry')}
              </button>
            )}
          </div>
          {v && (
            <>
              {(!v.writable || locked) && <strong>{t('hosting.read')}</strong>}
              {!dirty && v.writable && !locked && !waiting && others.length > 0 && (
                <div
                  className="prep-recoveries"
                  role="group"
                  aria-label={t('prepare.drafts', { count: others.length })}
                >
                  {others.length > 1 && (
                    <strong>{t('prepare.drafts', { count: others.length })}</strong>
                  )}
                  <div>
                    {others.map(({ id, value }) => (
                      <button
                        key={id}
                        style={cancelBtn}
                        disabled={busy}
                        onClick={() => {
                          if (localStorage.getItem(id) !== JSON.stringify(value)) {
                            list()
                            return
                          }
                          try {
                            localStorage.setItem(slot, JSON.stringify(value))
                            localStorage.removeItem(id)
                          } catch {
                            fail('prepare.failed')
                            return
                          }
                          setDraft(value)
                          reopen((count) => count + 1)
                          if (value.scene || value.previewId)
                            previewAt(value.scene || value.previewId || '')
                          offer(others.filter((d) => d.id !== id))
                        }}
                      >
                        {t('prepare.restore', { n: value.revision })} ·{' '}
                        {(
                          value.text ||
                          value.personName ||
                          value.label ||
                          value.picks?.[0].label ||
                          value.attitude
                        )
                          ?.trim()
                          .slice(0, 48) || t('prepare.blankDraft')}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {stale && !error && <span role="alert">{t('prepare.changed')}</span>}
              <PreparationFields
                key={slot + restored}
                initial={restored ? undefined : initial}
                view={v}
                draft={draft}
                edit={(delta) => {
                  notify('')
                  if (error === 'prepare.changed' && !hasInput({ ...draft, ...delta })) fail('')
                  store({
                    ...draft,
                    ...delta,
                    previewId: preview,
                    revision: dirty ? draft.revision : v.revision,
                  })
                }}
                preview={preview}
                previewAt={(id) => {
                  notify('')
                  previewAt(id)
                }}
                rememberSource={() => {
                  try {
                    sessionStorage.setItem(
                      key + 'preview',
                      JSON.stringify({ id: preview, focus: v.focus })
                    )
                  } catch {
                    /* A preview must never block writing. */
                  }
                }}
                save={(command) => void sync(command)}
                blocked={busy || !!waiting || !!stale || unsafe}
                readOnly={locked || !v.writable}
                frozen={busy || !!waiting}
              />
              {dirty && (
                <div className="hosting-actions prep-draft">
                  <button
                    style={cancelBtn}
                    disabled={busy || !!waiting || unsafe}
                    onClick={() => {
                      offer(drafts(key))
                      choose(key + 'draft:' + crypto.randomUUID())
                      setDraft({ revision: v.revision })
                    }}
                  >
                    {t('prepare.keep')}
                  </button>
                  <span>{t('prepare.local', { n: draft.revision })}</span>
                  {stale && (
                    <button
                      style={cancelBtn}
                      disabled={busy || !!waiting}
                      onClick={() => store({ ...draft, revision: v.revision })}
                    >
                      {t('prepare.review', { n: v.revision })}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          <div className="hosting-actions prep-tools">
            {v && <PreparationReferences view={v} />}
            {v && !waiting && !error && (
              <button style={cancelBtn} disabled={busy || unsafe} onClick={() => void sync()}>
                {t('hosting.refresh')}
              </button>
            )}
            <button style={cancelBtn} disabled={unsafe} onClick={exit}>
              {t('prepare.back')}
            </button>
          </div>
        </div>
      )}
    </CharacterDialog>
  )
}
