import SavedAnnouncement from '../../components/settings/SavedAnnouncement'
import { useTranslation } from 'react-i18next'
import { sharedUpdates } from './story'
import { discardArt } from './moduleResources'
import Floating from '../../components/Floating'
import ConfirmModal from '../../components/settings/ConfirmModal'
import { useState, useEffect, useEffectEvent, useRef } from 'react'
import RouteFallback from '../../components/RouteFallback'
import { Outlet } from 'react-router-dom'
import api from '../../api/client'
import { bindSettings, type Table, type Session, type Module } from './store'

import DraftComparison from './DraftComparison'
import {
  TableDrafts,
  matchesTarget,
  applyChange,
  previewChanges,
  original,
  sameTarget,
  submission,
  validSnapshot,
  type Change,
  type Draft,
  type Receipt,
  type Snapshot,
  type Submission,
} from './tableDraft'

export default function TableLayout({ actor }: { actor: string }) {
  const { t, i18n } = useTranslation()
  const [library, setLibrary] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [review, setReview] = useState<{ version: number; labels: string[] } | null>(null)
  const [pulling, setPulling] = useState(false)
  const blocked = useRef(false)
  const loading = useRef(false)
  const edits = useRef(0)
  const deletedNames = useRef(new WeakMap<Change, string>())
  const [alertText, setAlertText] = useState('')
  const [pending, setPending] = useState(false)
  const queue = useRef<Change[]>([])
  const timer = useRef<number | undefined>(undefined)
  const saving = useRef(false)
  const revision = useRef(0)

  const base = useRef<Snapshot | undefined>(undefined)
  const store = useRef<TableDrafts | undefined>(undefined)
  const request = useRef<Submission | undefined>(undefined)
  const active = useRef(true)
  const previous = useRef({ state: window.history.state, url: window.location.href })
  const unsafe = useRef(false)
  const [storageError, setStorageError] = useState(false)
  const [unknown, setUnknown] = useState(false)
  const [retryVerified, setRetryVerified] = useState(false)
  const [choices, setChoices] = useState<ReturnType<TableDrafts['list']>>([])
  const [comparison, compare] = useState<Snapshot>()
  const [restored, setRestored] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  useEffect(() => {
    if (!restoreFocus.current || pending || pulling) return
    restoreFocus.current = false
    // A keyboard retry can remove its own button. Never interrupt subsequent typing.
    if (document.activeElement === document.body)
      actions.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus()
  }, [pending, pulling, confirmed, error])

  function checkpoint() {
    if (!base.current || !store.current) return false
    const changes = queue.current
    const originals = changes
      .filter((c, i) => changes.findIndex((x) => sameTarget(c, x)) === i)
      .map((c) => original(base.current!, c))
    const ok = store.current.write({
      actor,
      generation: base.current.generation,
      revision: revision.current,
      changes,
      originals,
      request: request.current,
      conflict: blocked.current,
      updated: Date.now(),
    })
    if (!ok && !unsafe.current)
      previous.current = { state: window.history.state, url: window.location.href }
    unsafe.current = !ok
    setStorageError(!ok)
    return ok
  }
  function discover() {
    try {
      const all = store.current!.list()
      setChoices(all)
      return all
    } catch {
      setStorageError(true)
      return []
    }
  }
  function recover(key: string, snapshot: Snapshot) {
    if (queue.current.length || saving.current) return
    try {
      const draft: Draft = store.current!.select(key)
      if (draft.actor !== actor || draft.generation !== snapshot.generation) throw Error()
      const source = draft.originals.reduce(applyChange, snapshot)
      base.current = { ...source, revision: draft.revision }
      revision.current = draft.revision
      queue.current = draft.changes
      request.current = draft.request
      blocked.current = draft.conflict || draft.revision !== snapshot.revision || !!draft.request
      setConflict(blocked.current && !draft.request)
      setUnknown(!!draft.request)
      setConfirmed(false)
      setRestored(true)
      setLibrary(previewChanges(snapshot, draft.changes))
      setError(
        draft.request
          ? t('tableRecovery.unknown')
          : blocked.current
            ? t('tableRecovery.conflict')
            : t('tableRecovery.unsynced')
      )
    } catch {
      setError(t('tableRecovery.recoveryFailed'))
    }
  }
  function openSnapshot(s: Snapshot) {
    if (!validSnapshot(s, actor)) throw Error(t('common.loadFailed'))
    base.current = s
    revision.current = s.revision
    setLibrary(s)
    setError('')
    store.current = new TableDrafts(actor, s.generation)
    const records = discover()
    const last = records.find((r) => r.key === store.current!.preferred())
    if (last) recover(last.key, s)
  }
  function reviewPull() {
    const labels = queue.current.flatMap((c) => {
      if (c.kind === 'settings') {
        return [
          t('tableRecovery.settings'),
          ...(c.chapters ?? []).map((m) => t('tableRecovery.chapter') + ' · ' + m.title),
        ]
      }
      const kind = c.kind === 'sessions' ? t('tableRecovery.session') : t('tableRecovery.module')
      const name =
        (c.value as Module | Session | null)?.title ??
        deletedNames.current.get(c) ??
        (base.current && (original(base.current, c).value as Module | null)?.title)
      return [kind + ' · ' + (name || c.id) + (c.value ? '' : ' · ' + t('tableRecovery.deleting'))]
    })
    setReview({ version: edits.current, labels })
  }

  // Only the exact set of edits the user reviewed may be replaced. Coalescing
  // can change the content without changing the length of the queue.
  async function loadLibrary(approved?: number) {
    if (loading.current || saving.current || (library && approved !== edits.current)) return
    loading.current = true
    setReview(null)
    setPulling(true)
    try {
      const next = (await api.get('/table/library')) as Snapshot
      if (!active.current) return
      if (!library) {
        openSnapshot(next)
        return
      }
      if (!validSnapshot(next, actor) || next.generation !== base.current?.generation)
        throw Error(t('tableRecovery.scopeChanged'))
      if (edits.current !== approved) throw Error(t('tableRecovery.edited'))
      window.clearTimeout(timer.current)
      queue.current = []
      request.current = undefined
      blocked.current = false
      checkpoint()
      setConflict(false)
      setRestored(false)
      setUnknown(false)
      setRetryVerified(false)
      compare(undefined)
      openSnapshot(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      loading.current = false
      setPulling(false)
    }
  }
  const receiveInitial = useEffectEvent(openSnapshot)
  useEffect(() => {
    let live = true
    active.current = true
    api
      .get('/table/library')
      .then((data) => {
        if (live) receiveInitial(data as Snapshot)
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : String(e))
      })
    function guard(e: MouseEvent) {
      if (!unsafe.current || !queue.current.length || !(e.target instanceof Element)) return
      const link = e.target.closest('a[href]')
      if (
        !link ||
        link.hasAttribute('download') ||
        link.getAttribute('target') === '_blank' ||
        e.ctrlKey ||
        e.metaKey
      )
        return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    function back(e: PopStateEvent) {
      if (!unsafe.current || !queue.current.length) return
      e.stopImmediatePropagation()
      window.history.pushState(previous.current.state, '', previous.current.url)
    }
    window.addEventListener('click', guard, true)
    window.addEventListener('popstate', back, true)
    function warn(e: BeforeUnloadEvent) {
      if (queue.current.length && unsafe.current) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      active.current = false
      window.removeEventListener('click', guard, true)
      window.removeEventListener('popstate', back, true)
      window.clearTimeout(timer.current)
      live = false
      window.removeEventListener('beforeunload', warn)
    }
  }, [])
  function acknowledge(saved: Receipt) {
    const art = saved.art
    if (art && Object.keys(art).length) {
      const resolve = (m: Module) =>
        m.assets
          ? { ...m, assets: m.assets.map((a) => (art[a.id] ? { ...a, ...art[a.id] } : a)) }
          : m
      setLibrary((prev) => (prev ? { ...prev, modules: prev.modules.map(resolve) } : prev))
      const head = queue.current[0]
      if (head.kind === 'modules' && head.value)
        queue.current[0] = { ...head, value: resolve(head.value as Module) }
      for (const next of queue.current.slice(1))
        if (next.kind === 'modules' && next.value) next.value = resolve(next.value as Module)
      discardArt(((head.value as Module)?.assets || []).filter((a) => art[a.id]))
    }
    const applied = queue.current.shift()!
    revision.current = saved.revision
    base.current = { ...applyChange(base.current!, applied), revision: saved.revision }
    if (applied.confirmedOnly) setLibrary(previewChanges(base.current, queue.current))
    request.current = undefined
    setUnknown(false)
    setRetryVerified(false)
    setRestored(false)
    blocked.current = false
    checkpoint()
  }
  async function check(keyboard = false) {
    if (loading.current || saving.current || !base.current) return
    restoreFocus.current = keyboard
    loading.current = true
    setPulling(true)
    setRetryVerified(false)
    const body = request.current
    try {
      const result = body?.request_id
        ? ((await api.post('/table/library/verify', body)) as Receipt & {
            status: string
            current_revision: number
          })
        : null
      const snapshot = (await api.get('/table/library')) as Snapshot
      if (!active.current) return
      if (!validSnapshot(snapshot, actor) || snapshot.generation !== base.current.generation)
        throw Error(t('tableRecovery.scopeChanged'))
      if (!body) {
        compare(snapshot)
        return
      }
      if (
        result &&
        snapshot.receipt_version === 1 &&
        result.art &&
        typeof result.art === 'object' &&
        body.request_id &&
        result.request_id === body.request_id &&
        result.current_revision === snapshot.revision &&
        body.actor === actor &&
        body.generation === snapshot.generation
      ) {
        if (
          result.status === 'applied' &&
          result.revision === body.revision + 1 &&
          result.revision === snapshot.revision &&
          matchesTarget(snapshot, body)
        ) {
          acknowledge(result)
          base.current = snapshot
          setLibrary(previewChanges(snapshot, queue.current))
          setConfirmed(!queue.current.length && !unsafe.current)
          setError(queue.current.length ? t('tableRecovery.partial') : '')
          if (!queue.current.length) discover()
          return
        }
        if (
          result.status === 'absent' &&
          snapshot.revision === body.revision &&
          result.revision === null
        ) {
          setRetryVerified(true)
          setError(t('tableRecovery.absent'))
          return
        }
      }
      setError(t('tableRecovery.uncertain'))
      compare(snapshot)
    } catch {
      setError(body ? t('tableRecovery.offline') : t('tableRecovery.readFailed'))
    } finally {
      loading.current = false
      setPulling(false)
    }
  }
  async function flush(mode: 'auto' | 'retry' | 'verified' = 'auto', keyboard = false) {
    const verified = mode === 'verified'
    if (!active.current || saving.current || loading.current || !queue.current.length) return
    if (
      (blocked.current || request.current) &&
      !(verified && retryVerified && request.current?.request_id)
    )
      return
    restoreFocus.current = keyboard
    saving.current = true
    setConfirmed(false)
    setError('')
    setConflict(false)
    setPending(true)
    setRetryVerified(false)
    try {
      while (active.current && queue.current.length) {
        const body = request.current ?? submission(base.current!, actor, queue.current[0])
        request.current = body
        if (!checkpoint()) {
          if (!verified) request.current = undefined
          return
        }
        const saved = (await api.put('/table/library', body)) as Receipt
        if (
          saved?.revision !== body.revision + 1 ||
          (body.request_id && saved.request_id !== body.request_id)
        )
          throw Error(t('tableRecovery.unknown'))
        if (!active.current) return
        acknowledge(saved)
        if (unsafe.current) return
      }
      if (active.current) {
        discover()
        if (mode !== 'auto' && !queue.current.length && !unsafe.current) setConfirmed(true)
      }
    } catch (e) {
      if (!active.current) return
      const status = (e as { status?: number } | null)?.status
      const msg = e instanceof Error ? e.message : String(e)
      // A gateway may return 503 even when the library transaction already committed.
      const ambiguous = !status || status === 408 || status >= 500 || verified
      blocked.current = ambiguous || status === 409 || status === 401 || status === 403
      if (!ambiguous) request.current = undefined
      setUnknown(ambiguous)
      setConflict(status === 409 && !ambiguous)
      setError(ambiguous ? t('tableRecovery.notSent') : msg)
      checkpoint()
    } finally {
      saving.current = false
      setPending(false)
    }
  }
  function change(c: Change, display?: 'confirmed'): boolean {
    if (c.kind === 'modules' && !c.value && library?.sessions.some((s) => s.moduleId === c.id)) {
      setAlertText(t('tableRecovery.moduleInUse'))
      return false
    }
    edits.current++
    setReview(null)
    if (!c.value && c.kind !== 'settings') {
      const name = library?.[c.kind].find((item) => item.id === c.id)?.title
      if (name) deletedNames.current.set(c, name)
    }
    setConfirmed(false)
    // Host narration may claim a cost or reward. Wait for the matching save receipt.
    if (display === 'confirmed') c.confirmedOnly = true
    else setLibrary((prev) => (prev ? applyChange(prev, c) : prev))
    // Shared edits alternate between several modules on every keystroke.
    // Coalesce pending writes without crossing a delete, session or in-flight request.
    const pending = queue.current
    for (let i = pending.length - 1; i >= (request.current ? 1 : 0); i--) {
      const prior = pending[i]
      if (prior.removeStory || c.removeStory || prior.chapters || c.chapters || !c.value || !prior.value || prior.kind !== c.kind) break
      if (prior.id === c.id) {
        pending.splice(i, 1)
        break
      }
      if (c.kind !== 'modules' || !(c.value as Module).storyId) break
    }
    pending.push(c)
    checkpoint()
    window.clearTimeout(timer.current)
    if (blocked.current || unsafe.current || request.current) return true
    if (
      !c.value ||
      c.kind === 'sessions' ||
      (c.kind === 'modules' && (c.value as Module).prep) ||
      (c.kind === 'modules' && (c.value as Module).assets?.some((a) => a.id.startsWith('draft-')))
    )
      void flush()
    else timer.current = window.setTimeout(() => void flush(), 450)
    return true
  }
  const btnStyle = {
    padding: '6px 12px',
    minHeight: 36,
    minWidth: 0,
    flex: '1 1 122px',
    maxWidth: '100%',
    overflowWrap: 'anywhere',
    borderRadius: 6,
    border: '1px solid var(--border-control)',
    background: 'var(--bg-panel)',
    color: 'var(--text)',
    fontSize: 13,
    cursor: 'pointer',
  } as const
  const showChoices = !!library && !queue.current.length && choices.length > 0
  const saved = confirmed && !error && !storageError && !pending && !queue.current.length
  const notice =
    error || storageError || showChoices || confirmed ? (
      <div
        data-unsaved-table={unsafe.current || undefined}
        role={error || storageError ? 'alert' : saved ? undefined : 'status'}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          maxHeight: '40dvh',
          overflowY: 'auto',
          flexShrink: 0,
          alignItems: 'center',
          gap: 10,
          padding: '10px 16px',
          background:
            error || storageError
              ? 'color-mix(in srgb, var(--red) 12%, var(--bg-card))'
              : 'var(--bg-card)',
          borderBottom:
            error || storageError
              ? '1px solid color-mix(in srgb, var(--red) 45%, var(--border))'
              : '1px solid var(--border)',
          color: 'var(--text)',
          fontSize: 13,
        }}
      >
        <div style={{ flex: '1 1 220px', overflowWrap: 'anywhere' }}>
          <strong>
            {!library
              ? t('common.loadFailed')
              : storageError
                ? t('tableRecovery.storage')
                : error
                  ? t('tableRecovery.blocked')
                  : showChoices && !saved
                    ? t('tableRecovery.found')
                    : t('common.saved')}
          </strong>
          {storageError && (
            <div>{unsafe.current ? t('tableRecovery.quota') : t('tableRecovery.unreadable')}</div>
          )}
          {error && <> · {error}</>}
          {library && error && !storageError && (
            <div>
              {restored ? t('tableRecovery.restored') : t('tableRecovery.draft')} ·{' '}
              {t('tableRecovery.stats', {
                revision: revision.current,
                total: queue.current.length,
              })}
            </div>
          )}
          {conflict && <div>{t('tableRecovery.discardHint')}</div>}
          {showChoices &&
            choices.map(({ key, data }) => (
              <div key={key}>
                <button style={btnStyle} onClick={() => recover(key, base.current!)}>
                  {t('tableRecovery.restore')} ·{' '}
                  {data.changes
                    .map((c) => (c.value as Module | null)?.title || c.id)
                    .join(i18n.language === 'zh-CN' ? '、' : ', ')}{' '}
                  · {t('tableRecovery.version', { revision: data.revision })} ·{' '}
                  {new Date(data.updated).toLocaleString(i18n.language)}
                </button>
              </div>
            ))}
        </div>
        <div ref={actions} style={{ display: 'flex', minWidth: 0, gap: 8, flexWrap: 'wrap' }}>
          {storageError && library && (
            <button
              style={btnStyle}
              onClick={() => {
                if (!queue.current.length) {
                  setStorageError(false)
                  discover()
                  return
                }
                if (checkpoint() && !blocked.current && !saving.current)
                  setError(t('tableRecovery.stored'))
              }}
            >
              {t('tableRecovery.keep')}
            </button>
          )}
          {unknown && (
            <button
              style={btnStyle}
              aria-disabled={pulling}
              aria-busy={pulling}
              onClick={(e) => void check(e.detail === 0)}
            >
              {pulling ? t('tableRecovery.checking') : t('tableRecovery.verify')}
            </button>
          )}
          {retryVerified && (
            <button
              style={btnStyle}
              disabled={pulling || storageError}
              onClick={(e) => void flush('verified', e.detail === 0)}
            >
              {t('tableRecovery.retryOriginal')}
            </button>
          )}
          {(conflict || unknown || restored || unsafe.current) && library && (
            <button style={btnStyle} disabled={pulling || pending} onClick={reviewPull}>
              {t('tableRecovery.pull')}
            </button>
          )}
          {error && library && !unknown && (
            <button
              style={btnStyle}
              aria-disabled={pulling || pending}
              aria-busy={pulling}
              onClick={(e) => void check(e.detail === 0)}
            >
              {pulling ? t('common.loading') : t('tableRecovery.compare')}
            </button>
          )}
          {error && (!library || (!blocked.current && !storageError)) && (
            <button
              style={btnStyle}
              disabled={pulling || pending}
              onClick={(e) => (library ? void flush('retry', e.detail === 0) : void loadLibrary())}
            >
              {t('tableRecovery.retry')}
            </button>
          )}
          {saved && (
            <button style={btnStyle} onClick={() => setConfirmed(false)}>
              {t('tableRecovery.close')}
            </button>
          )}
          {library && queue.current.length > 0 && (
            <button
              style={btnStyle}
              onClick={() => {
                const a = document.createElement('a')
                a.href = URL.createObjectURL(
                  new Blob([JSON.stringify(library, null, 2)], { type: 'application/json' })
                )
                a.download = t('tableRecovery.filename')
                a.click()
                setTimeout(() => URL.revokeObjectURL(a.href), 1000)
              }}
            >
              {t('tableRecovery.export')}
            </button>
          )}
        </div>
      </div>
    ) : null
  if (!library) return notice ?? <RouteFallback />
  const table: Table = {
    ...library,
    syncBlocked: !!error || storageError,
    async refreshSaved(expected) {
      const before = base.current
      const version = edits.current
      const clean = () => active.current && before === base.current && version === edits.current &&
        !loading.current && !saving.current && !queue.current.length && !request.current &&
        !blocked.current && !unsafe.current
      if (!before || !clean() || before.revision === expected) return
      const next = await api.get('/table/library') as Snapshot
      if (!clean()) return
      if (!validSnapshot(next, actor) || next.generation !== before.generation || next.revision < expected)
        throw Error(t('tableRecovery.scopeChanged'))
      base.current = next
      revision.current = next.revision
      setLibrary(next)
    },
    async savedRevision(flushPending = false) {
      if (flushPending && queue.current.length && !saving.current && !blocked.current && !unsafe.current)
        await flush()
      const until = Date.now() + 30000
      while (active.current && saving.current && Date.now() < until)
        await new Promise((resolve) => window.setTimeout(resolve, 50))
      if (
        !active.current ||
        blocked.current ||
        unsafe.current ||
        loading.current ||
        queue.current.length ||
        saving.current ||
        !base.current
      )
        throw new DOMException('本次行动尚未确认保存，请先处理同步提示。',
          blocked.current || unsafe.current ? 'SaveBlocked' : 'TimeoutError')
      return base.current.revision
    },
    modules: library.modules.map((m) => bindSettings(m, library.settings)),
    saveModule: (value, options) => {
      const story = library.settings.stories?.find((s) => s.id === value.storyId)
      const campaign = story?.campaign
      if (
        story &&
        campaign &&
        !story.order?.includes(value.id) &&
        !library.modules.some((m) => m.id === value.id)
      ) {
        change({
          kind: 'settings',
          id: 'preferences',
          value: {
            ...library.settings,
            stories: library.settings.stories?.map((s) =>
              s === story ? { ...s, order: [...(s.order ?? []), value.id] } : s
            ),
          },
        })
      }
      for (const peer of sharedUpdates(library.modules, value, campaign))
        change({ kind: 'modules', id: peer.id, value: peer })
      change({
        kind: 'modules',
        id: value.id,
        value: options?.preserveEditedAt ? value : { ...value, editedAt: Date.now() },
      })
    },
    saveSession: (value, display) => change({ kind: 'sessions', id: value.id, value }, display),
    deleteModule: (id, cleanup) => change({ cleanup, kind: 'modules', id, value: null }),
    deleteSession: (id) => change({ kind: 'sessions', id, value: null }),
    saveSettings: (value, chapters, removeStory) =>
      change({ kind: 'settings', id: 'preferences', value, chapters, removeStory }),
  }
  return (
    <>
      <SavedAnnouncement saved={saved} />
      {notice}
      {comparison && (
        <DraftComparison
          base={base.current!}
          local={library}
          server={comparison}
          changes={queue.current}
          onClose={() => compare(undefined)}
        />
      )}
      {review && (
        <ConfirmModal
          title={t('tableRecovery.discardTitle')}
          message={t('tableRecovery.discardBody')}
          confirmLabel={t('tableRecovery.discardAction')}
          onClose={() => setReview(null)}
          onConfirm={() => void loadLibrary(review.version)}
        >
          <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.6 }}>
            {review.labels.map((label, index) => (
              <li key={index}>{label}</li>
            ))}
          </ul>
        </ConfirmModal>
      )}
      <Floating text={alertText} error onDismiss={() => setAlertText('')} />
      {pending && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            left: '50%',
            transform: 'translateX(-50%)',
            bottom: 'calc(var(--shell-bottom, 0px) + 12px)',
            zIndex: 90,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 12px',
            borderRadius: 999,
            border: '1px solid var(--border)',
            background: 'var(--bg-card)',
            color: 'var(--text-dim)',
            fontSize: 12,
            boxShadow: 'var(--shadow)',
            pointerEvents: 'none',
          }}
        >
          <span className="table-spin" style={{ width: 12, height: 12 }} />
          {t('tableRecovery.syncing')}
        </div>
      )}
      <Outlet context={table} />
    </>
  )
}
