import { createPortal } from 'react-dom'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { LuNotebookPen } from 'react-icons/lu'
import { gmScreen, type Schema } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { cancelBtn, inputStyle, submitBtn } from './campaignEditorShared'
import { editorKey, type Draft } from './HostActions'
import HostDrafts from './HostDrafts'
type View = Schema<'PlayView'>
type Command = Schema<'PlayAction'>
type Session = Schema<'SessionView'>
type Dispatch = (
  values: Partial<Command> & { action: Command['action'] },
  close?: () => void
) => Promise<boolean>
function empty(revision: number): Draft {
  return { note: '', summary: '', plan: '', task: '', revision, when: new Date().toISOString() }
}
// A quota error must not discard the current tab's text on SPA Back.
const unsaved = new Map<string, Draft>()
const hasText = (d: Draft) => Boolean(d.note || d.summary || d.plan || d.task)

export default function RecordEditor({
  campaignName,
  localChange,
  data,
  item,
  submit,
  busy,
}: {
  localChange?: { from: number; to: number }
  campaignName: string
  data: View
  item: Session
  submit: Dispatch
  busy: boolean
}) {
  const { t } = useTranslation()
  const [ending, setEnding] = useState(false)
  const [retained, setRetained] = useState<string[]>([])
  useEffect(() => {
    if (!ending || data.converted) return
    let live = true
    void gmScreen
      .get(data.campaign_id)
      .then(({ panels }) => {
        if (live)
          setRetained(
            panels.flatMap((p) => {
              if (
                p.kind === 'initiative' &&
                Array.isArray(p.state.entries) &&
                p.state.entries.length &&
                !p.state.finished
              )
                return [
                  (p.title || t('desk.battle')) +
                    ' · ' +
                    t('gmScreen.initiative.round', { round: Number(p.state.round) || 1 }),
                ]
              return p.reset_scopes?.includes('session')
                ? [p.title || t('gmScreen.kinds.' + p.kind)]
                : []
            })
          )
      })
      .catch(() => {
        /* Closing the session never depends on the optional board. */
      })
    return () => {
      live = false
    }
  }, [ending, data.campaign_id, data.converted, t])
  const key = editorKey(data, item.id)
  const [broken, setBroken] = useState(() => unsaved.has(key))
  const [draft, setDraft] = useState<Draft>(() => {
    const memory = unsaved.get(key)
    if (memory) return memory
    try {
      return JSON.parse(localStorage.getItem(key) || 'null') || empty(data.revision)
    } catch {
      return empty(data.revision)
    }
  })
  const dirty = hasText(draft)
  const ownChange =
    !item.ended &&
    localChange?.to === data.revision &&
    draft.revision >= localChange.from &&
    draft.revision < data.revision
  const stale = dirty && draft.revision !== data.revision && !ownChange
  useEffect(() => {
    if (!dirty || !ownChange || broken) return
    const next = { ...draft, revision: data.revision }
    try {
      if (localStorage.getItem(key) === JSON.stringify(draft)) {
        localStorage.setItem(key, JSON.stringify(next))
        setDraft(next)
      }
    } catch {
      setBroken(true)
    }
  }, [dirty, ownChange, broken, draft, key, data.revision])
  const update = (changes: Partial<Draft>) => {
    const next = { ...(dirty ? draft : empty(data.revision)), ...changes }
    setDraft(next)
    try {
      if (hasText(next)) localStorage.setItem(key, JSON.stringify(next))
      else localStorage.removeItem(key)
      unsaved.delete(key)
      setBroken(false)
    } catch {
      if (hasText(next)) unsaved.set(key, next)
      else unsaved.delete(key)
      setBroken(hasText(next))
    }
  }
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (broken || e.key !== key || !e.oldValue || e.oldValue !== JSON.stringify(draft)) return
      // A different tab may have verified this receipt after a lost reply.
      if (e.newValue === null) setDraft(empty(data.revision))
      else {
        try {
          setDraft(JSON.parse(e.newValue))
        } catch {
          setBroken(true)
        }
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [broken, key, data.revision, draft])
  useEffect(() => {
    if (!broken) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    const stopLeaving = (e: MouseEvent) => {
      if (
        e.target instanceof Element &&
        !e.target.closest('.hosting-draft') &&
        e.target.closest('a,button')
      ) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', stopLeaving, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', stopLeaving, true)
    }
  }, [broken])
  const send = async (
    action: Command['action'],
    text: string,
    clear: Partial<Draft>,
    extra: Partial<Command> = {},
    close?: () => void
  ) => {
    if (stale || broken || busy) return
    const ok = await submit({ action, session_id: item.id, body: text, ...extra }, close)
    if (ok) {
      update({ ...clear, revision: data.revision + 1 })
      setEnding(false)
    }
  }
  const download = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' })
    )
    a.download = 'session-' + item.number + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  if (!data.writable) return null
  const active = !item.ended
  const disabled = busy || broken || stale
  const warning = (
    <>
      {broken && (
        <div role="alert">
          {t('hosting.localError')}{' '}
          <button style={cancelBtn} onClick={() => update({})}>
            {t('hosting.retry')}
          </button>
        </div>
      )}
      {stale && (
        <div role="alert">
          {t('hosting.conflict')}{' '}
          {t('hosting.version', { base: draft.revision, now: data.revision })}{' '}
          <button style={cancelBtn} onClick={() => update({ revision: data.revision })}>
            {t('hosting.compare')}
          </button>
        </div>
      )}
      {dirty && (
        <div className="hosting-actions">
          <span>{t('hosting.draft')}</span>
          <button style={cancelBtn} disabled={busy} onClick={download}>
            {t('hosting.export')}
          </button>
          <button style={cancelBtn} disabled={busy} onClick={() => update(empty(data.revision))}>
            {t('hosting.discard')}
          </button>
        </div>
      )}
    </>
  )
  return (
    <div className="hosting-draft hosting-fields">
      {(!ending || !active) && (
        <HostDrafts
          campaignName={campaignName}
          actor={data.actor}
          view={data}
          sid={item.id}
          dirty={dirty}
          blocked={busy || broken}
          restore={setDraft}
        />
      )}
      {(!ending || !active) && warning}
      {!active && (draft.summary || draft.plan || draft.task) && (
        <div role="alert">
          {t('hosting.draft')} ·{' '}
          {[draft.summary, draft.plan, draft.task].filter(Boolean).join(' · ')}
        </div>
      )}
      <label>
        {t('hosting.note')}
        <textarea
          rows={2}
          maxLength={20000}
          disabled={busy}
          value={draft.note}
          onChange={(e) => update({ note: e.target.value })}
          style={inputStyle}
        />
      </label>
      <div className="hosting-actions">
        <button
          style={submitBtn}
          disabled={disabled || !draft.note.trim()}
          onClick={() =>
            void send(
              active ? 'note' : 'append',
              draft.note,
              { note: '' },
              { occurred: draft.when }
            )
          }
        >
          <LuNotebookPen size={15} />
          {active ? t('hosting.save') : t('hosting.late', { n: item.number })}
        </button>
        {active && (
          <button
            style={cancelBtn}
            disabled={busy || broken || Boolean(draft.note || draft.task)}
            onClick={() => {
              setRetained([])
              setEnding(true)
            }}
          >
            {t('hosting.end')}
          </button>
        )}
      </div>
      {active && (
        <div className="hosting-actions">
          <input
            aria-label={t('hosting.todo')}
            placeholder={t('hosting.todo')}
            maxLength={20000}
            style={{ ...inputStyle, flex: '1 1 140px' }}
            disabled={busy}
            value={draft.task}
            onChange={(e) => update({ task: e.target.value })}
          />
          <button
            style={cancelBtn}
            disabled={disabled || !draft.task.trim()}
            onClick={() => void send('task', draft.task, { task: '' })}
          >
            {t('hosting.add')}
          </button>
        </div>
      )}
      {ending &&
        active &&
        createPortal(
          <CharacterDialog
            maxWidth={540}
            title={t('hosting.end') + ' · ' + t('hosting.active', { n: item.number })}
            onClose={busy || broken ? undefined : () => setEnding(false)}
          >
            {(close) => (
              <div className="hosting-fields hosting-draft">
                {warning}
                {retained.length > 0 && (
                  <div role="status">
                    <strong>{t('desk.keepValues')}</strong>
                    <div>{retained.join(' · ')}</div>
                  </div>
                )}
                <label>
                  {t('hosting.summary')}
                  <textarea
                    maxLength={20000}
                    rows={3}
                    style={inputStyle}
                    disabled={busy}
                    value={draft.summary}
                    onChange={(e) => update({ summary: e.target.value })}
                  />
                </label>
                <label>
                  {t('hosting.plan')}
                  <textarea
                    maxLength={20000}
                    rows={2}
                    style={inputStyle}
                    disabled={busy}
                    value={draft.plan}
                    onChange={(e) => update({ plan: e.target.value })}
                  />
                </label>
                <button
                  style={submitBtn}
                  disabled={disabled}
                  onClick={() =>
                    void send(
                      'end',
                      draft.summary,
                      empty(data.revision + 1),
                      { plan: draft.plan },
                      close
                    )
                  }
                >
                  {t('hosting.end')}
                </button>
              </div>
            )}
          </CharacterDialog>,
          document.body
        )}
    </div>
  )
}
