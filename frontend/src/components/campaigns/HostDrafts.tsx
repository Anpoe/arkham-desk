import { useEffect, useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import type { Schema } from '../../api'
import './hostPlay.css'
import CharacterDialog from '../characters/CharacterDialog'
import { drafts, editorKey, hasPending, type Draft, type Entry } from './HostActions'
import { cancelBtn, submitBtn } from './campaignEditorShared'

type Props = {
  campaignName?: string
  actor: string
  view?: Schema<'PlayView'>
  sid?: string
  blocked?: boolean
  dirty?: boolean
  restore?: (draft: Draft) => void
}

export default function HostDrafts({ campaignName, actor, view, sid, dirty, blocked, restore }: Props) {
  const { t } = useTranslation()
  const opener = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [, rerender] = useState(0)
  useEffect(() => {
    const update = () => rerender((x) => x + 1)
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  let rows = drafts(actor)
  if (view && sid) {
    try {
      const key = editorKey(view, sid)
      rows = rows.filter(
        (r) =>
          r.key !== key &&
          r.cid === view.campaign_id &&
          r.sid === sid &&
          r.generation === view.generation
      )
    } catch {
      return null
    }
  }
  if (!rows.length && !open) return null
  const title = t(view ? 'hosting.recover' : 'hosting.draftsOnly')
  function take(entry: Entry, discard: boolean, close: () => void) {
    try {
      if (localStorage.getItem(entry.key) !== entry.raw) {
        setError(t('hosting.unavailable'))
        return
      }
      if (!discard) {
        if (!view || !sid || !restore || !view.writable || dirty) return
        if (blocked || hasPending(view)) {
          setError(t('hosting.recheck'))
          return
        }
        const target = editorKey(view, sid)
        if (localStorage.getItem(target)) throw Error('occupied')
        localStorage.setItem(target, entry.raw)
        restore(entry.draft)
      }
      localStorage.removeItem(entry.key)
      close()
    } catch {
      setError(t('hosting.localError'))
    }
  }
  function download(entry: Entry) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([entry.raw], { type: 'application/json' }))
    link.download = 'draft-' + entry.cid.slice(0, 8) + '-' + entry.sid.slice(0, 8) + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <>
      <button
        ref={opener}
        style={cancelBtn}
        onClick={() => {
          setOpen(true)
          setError('')
        }}
      >
        {title}
      </button>
      {open &&
        createPortal(
          <CharacterDialog
            maxWidth={540}
            title={title}
            onClose={() => {
              const source = opener.current
              const fallback =
                source?.closest('.hosting-draft')?.querySelector('textarea') ??
                source?.nextElementSibling
              setOpen(false)
              window.requestAnimationFrame(() => {
                if (
                  !source?.isConnected &&
                  fallback instanceof HTMLElement &&
                  fallback.isConnected &&
                  document.activeElement === document.body
                )
                  fallback.focus()
              })
            }}
          >
            {(close) => (
              <div className="hosting-fields hosting-draft">
                {!view && <div role="status">{t('hosting.orphan')}</div>}
                {dirty && <div role="alert">{t('hosting.keep')}</div>}
                {error && <div role="alert">{error}</div>}
                {rows.map((r) => (
                  <section key={r.key} className="hosting-fields hosting-play">
                    <strong>
                      {campaignName && view?.actor===actor && view.campaign_id===r.cid && view.generation===r.generation && view.sessions.some(x=>x.id===r.sid)
                        ? t('draftIdentity.session',{name:campaignName,n:view.sessions.find(x=>x.id===r.sid)?.number})
                        : r.cid.slice(-6)+' · '+r.sid.slice(-6)}
                    </strong>
                    <span>{new Date(r.draft.when).toLocaleString()} · {r.cid.slice(-6)} / {r.sid.slice(-6)}</span>
                    {view && (
                      <span>
                        {t('hosting.version', { base: r.draft.revision, now: view.revision })}
                      </span>
                    )}
                    {(['note', 'task', 'summary', 'plan'] as const).map(
                      (k) =>
                        r.draft[k] && (
                          <div key={k} style={{ whiteSpace: 'pre-wrap' }}>
                            {t(k === 'task' ? 'hosting.todo' : 'hosting.' + k)} · {r.draft[k]}
                          </div>
                        )
                    )}
                    <div className="hosting-actions">
                      {restore && (
                        <button
                          style={submitBtn}
                          disabled={dirty || blocked}
                          onClick={() => take(r, false, close)}
                        >
                          {t('hosting.restore')}
                        </button>
                      )}
                      <button style={cancelBtn} onClick={() => download(r)}>
                        {t('hosting.export')}
                      </button>
                      <button
                        style={cancelBtn}
                        onClick={() => {
                          if (confirm(t('hosting.discardConfirm'))) take(r, true, close)
                        }}
                      >
                        {t('hosting.discard')}
                      </button>
                    </div>
                  </section>
                ))}
              </div>
            )}
          </CharacterDialog>,
          document.body
        )}
    </>
  )
}
