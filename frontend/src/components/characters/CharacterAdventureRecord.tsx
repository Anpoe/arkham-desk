import { normalizeTables } from '../campaigns/wikiTables'
import MarkdownTools from '../MarkdownTools'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import JournalExcerpt from './JournalExcerpt'
import { LuGripVertical, LuMaximize2, LuMinimize2, LuPencil, LuTrash2 } from 'react-icons/lu'
import { LuX, LuCheck, LuBookOpen, LuEyeOff, LuEye } from 'react-icons/lu'
import MarkdownFiles, { useMarkdownFiles } from '../campaigns/MarkdownFiles'
import GrimoireEmbedPicker from '../campaigns/GrimoireEmbedPicker'
import WikiMarkdown from '../campaigns/WikiMarkdown'
import { iconBtn } from './characterStyles'
import { goldBtn } from '../campaigns/wikiShared'

export default function CharacterAdventureRecord({
  entryId,
  position,
  total = 0,
  onMove,
  title,
  body,
  readOnly,
  campaignId,
  pages = [],
  onSave,
  onDelete,
  initiallyEditing = false,
  onCancel,
}: {
  entryId?: string
  position?: number
  total?: number
  onMove?: (delta: number) => void
  title: string
  body: string
  readOnly: boolean
  campaignId?: string
  pages?: { id: string; title: string; slug?: string | null }[]
  onSave: (title: string, body: string) => void
  onDelete?: () => void
  initiallyEditing?: boolean
  onCancel?: () => void
}) {
  const { t } = useTranslation()
  // Older clients saved the placeholder as the title of untitled entries.
  const heading = title.trim() === t('adventureLog.newEntry') ? '' : title.trim()
  const actionName = heading || t('adventureLog.record')
  const [editing, setEditing] = useState(initiallyEditing)
  const [draft, setDraft] = useState(body)
  const [preview, setPreview] = useState(false)
  const [expanded, setExpanded] = useState(true)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const uploads = useMarkdownFiles()
  const [picker, setPicker] = useState(false)
  function insert(before: string, after = '', lines = false) {
    const el = input.current
    if (!el) return
    const start = lines ? draft.lastIndexOf('\n', el.selectionStart - 1) + 1 : el.selectionStart
    const end = el.selectionEnd
    const selected = draft.slice(start, end)
    const text = before + (lines ? selected.split('\n').join('\n' + before) : selected) + after
    setDraft(draft.slice(0, start) + text + draft.slice(end))
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + text.length - after.length, start + text.length - after.length)
    })
  }
  const active = editing && !readOnly
  useLayoutEffect(() => {
    if (!active || !expanded) return
    const node = dialog.current!
    if (node.showModal) node.showModal()
    else node.open = true
    const viewport = window.visualViewport
    const fit = () => {
      if (!viewport) return
      node.style.setProperty('--visible-height', viewport.height + 'px')
      node.style.setProperty('--visible-top', viewport.offsetTop + 'px')
    }
    fit()
    viewport?.addEventListener('resize', fit)
    viewport?.addEventListener('scroll', fit)
    return () => {
      viewport?.removeEventListener('resize', fit)
      viewport?.removeEventListener('scroll', fit)
      node.close?.()
    }
  }, [active, expanded])
  useLayoutEffect(() => {
    if (active && !preview) input.current?.focus({ preventScroll: true })
  }, [active, expanded, preview])

  const previewLabel = t(preview ? 'adventureLog.writeMarkdown' : 'adventureLog.previewMarkdown')
  const resizeLabel = t(expanded ? 'adventureLog.shrink' : 'adventureLog.expand')
  const editor = active && (
    <>
      <form
        className="adventure-writer"
        onSubmit={(event) => {
          event.preventDefault()
          onSave(title, normalizeTables(draft))
          setEditing(false)
        }}
      >
        <div className="adventure-writer-tools">
          <div
            className="writer-scroll"
            onMouseDown={(e) => {
              if (e.currentTarget.contains(e.target as Node)) e.preventDefault()
            }}
          >
            {!preview && (
              <>
                <div className="md-format">
                  <MarkdownTools target={input} change={setDraft} compact />
                </div>
                <button
                  type="button"
                  title={t('wiki.insertEmbed')}
                  aria-label={t('wiki.insertEmbed')}
                  onClick={() => setPicker(true)}
                >
                  <LuBookOpen />
                </button>
                <MarkdownFiles
                  {...uploads}
                  compact
                  campaignId={campaignId}
                  onInsert={(s) => insert(s)}
                />
                <button
                  type="button"
                  aria-label={t('wiki.insertSecret')}
                  title={t('wiki.insertSecret') + ' · 仅角色拥有者和战役 GM 可见'}
                  onClick={() => insert('||', '||')}
                >
                  <LuEyeOff />
                </button>
              </>
            )}
            <button
              type="button"
              title={resizeLabel}
              aria-label={resizeLabel}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <LuMinimize2 /> : <LuMaximize2 />}
            </button>
          </div>
          <button
            type="button"
            title={previewLabel}
            aria-label={previewLabel}
            aria-pressed={preview}
            onClick={() => setPreview(!preview)}
          >
            {preview ? <LuPencil /> : <LuEye />}
          </button>
          <button
            type="button"
            title={t('adventureLog.cancel')}
            aria-label={t('adventureLog.cancel')}
            onClick={() => {
              setEditing(false)
              onCancel?.()
            }}
          >
            <LuX />
          </button>
          <button
            type="submit"
            style={goldBtn}
            aria-label={t('adventureLog.save')}
            title={t('adventureLog.save')}
          >
            <LuCheck />
            <span>{t('adventureLog.save')}</span>
          </button>
        </div>
        <textarea
          ref={input}
          {...uploads.events}
          hidden={preview}
          maxLength={100_000}
          aria-label={t('adventureLog.markdown')}
          title={t('adventureLog.markdown')}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        {preview && (
          <div className="adventure-writer-preview">
            {draft.trim() ? (
              <WikiMarkdown
                pages={pages}
                body={draft}
                onBodyChange={setDraft}
                campaignId={campaignId}
                headingLevelOffset={3}
              />
            ) : (
              <p className="adventure-muted">{t('adventureLog.emptyRecord')}</p>
            )}
          </div>
        )}
      </form>
      {picker && (
        <GrimoireEmbedPicker
          campaignId={campaignId || ''}
          onClose={() => setPicker(false)}
          onInsert={(s) => {
            insert(s)
            setPicker(false)
          }}
        />
      )}
    </>
  )
  return (
    <article className="adventure-entry" data-entry={active ? undefined : entryId}>
      {active ? (
        expanded ? (
          <dialog
            className="adventure-focus"
            ref={dialog}
            aria-label={t('adventureLog.record')}
            onCancel={(e) => {
              e.preventDefault()
              setExpanded(false)
            }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {editor}
          </dialog>
        ) : (
          editor
        )
      ) : (
        <JournalExcerpt>
          <div className="adventure-entry-heading">
            {heading && <h3>{heading}</h3>}
            {!readOnly && (
              <div className="adventure-icon-actions">
                {total > 1 && onMove && (
                  <button
                    type="button"
                    data-journal-handle
                    style={iconBtn}
                    title={t('adventureLog.sortHint')}
                    aria-label={t('adventureLog.sortEntry', { position, total })}
                    aria-description={t('adventureLog.sortHint')}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                      event.preventDefault()
                      event.stopPropagation()
                      const handle = event.currentTarget
                      onMove(event.key === 'ArrowUp' ? -1 : 1)
                      requestAnimationFrame(() => handle.focus())
                    }}
                  >
                    <LuGripVertical size={16} />
                  </button>
                )}
                <button
                  type="button"
                  style={iconBtn}
                  aria-label={t('adventureLog.edit', { name: actionName })}
                  title={t('adventureLog.edit', { name: actionName })}
                  onClick={() => {
                    setPreview(false)
                    setDraft(body)
                    setExpanded(true)
                    setEditing(true)
                  }}
                >
                  <LuPencil size={14} />
                </button>
                {onDelete && (
                  <button
                    type="button"
                    style={iconBtn}
                    aria-label={t('adventureLog.remove', { name: actionName })}
                    title={t('adventureLog.remove', { name: actionName })}
                    onClick={onDelete}
                  >
                    <LuTrash2 size={14} />
                  </button>
                )}
              </div>
            )}
          </div>
          {body.trim() ? (
            <WikiMarkdown
              pages={pages}
              body={body}
              onBodyChange={readOnly ? undefined : (next) => onSave(title, normalizeTables(next))}
              campaignId={campaignId}
              headingLevelOffset={3}
            />
          ) : (
            <p className="adventure-muted">{t('adventureLog.emptyRecord')}</p>
          )}
        </JournalExcerpt>
      )}
    </article>
  )
}
