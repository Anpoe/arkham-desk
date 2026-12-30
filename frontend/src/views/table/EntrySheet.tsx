import { NpcData, stripHoistedMonsterMeta } from './NpcData'
import { RecordMeta, RecordProfile } from './records'
import NoteFacts from './NoteFacts'
import { AddAttachment, EntryResources, useAttachedEntries } from './SceneResources'
import { related } from './notes'
import type { Entry, Module } from './store'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LuPencilLine, LuX, LuPaperclip } from 'react-icons/lu'
import { SourceButton } from './PrepReferences'
import './notes.css'
import './prep.css'
import './folio.css'

export default function EntrySheet({
  m,
  e,
  entries,
  inspect,
  close,
  edit,
  actions,
  mobile,
  showing,
  toggle,
}: {
  m: Module
  e: Entry
  entries: Entry[]
  inspect: (entry: Entry) => void
  close: () => void
  edit?: (entry: Entry) => void
  actions?: ReactNode
  mobile: boolean
  showing: boolean
  toggle: () => void
}) {
  const { t } = useTranslation()
  const attachments = useAttachedEntries()
  const hasMedia = attachments?.has(e.id)
  const pocket = mobile && !!attachments && (!!edit || !!hasMedia)
  const [expanded, setExpanded] = useState(false)
  const [retained, retain] = useState(false)
  useEffect(() => {
    if (expanded) return retain(true)
    if (!retained) return
    const timer = window.setTimeout(
      () => retain(false),
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160
    )
    return () => window.clearTimeout(timer)
  }, [expanded, retained])
  const regionId = useId()
  const visible = mobile ? expanded : showing
  const label = visible ? '收起素材' : '查看素材'
  return (
    <section className="fade-in record-sheet">
      <div className="row">
        <h2>{e.name}</h2>
        {hasMedia || pocket ? (
          <button
            type="button"
            data-entry-toggle=""
            data-has-media={!!hasMedia}
            title={label}
            aria-label={label + ' ' + e.name}
            aria-expanded={visible}
            aria-controls={mobile ? regionId : undefined}
            onClick={() => (mobile ? setExpanded(!expanded) : toggle())}
          >
            <LuPaperclip />
          </button>
        ) : (
          edit && <AddAttachment entry={e} />
        )}
        {!mobile && hasMedia && edit && <AddAttachment entry={e} label="添加" />}
        {edit && (
          <button aria-label={t('common.edit') + ' ' + e.name} onClick={() => edit(e)}>
            <LuPencilLine />
          </button>
        )}{' '}
        <button aria-label={t('common.close') + ' ' + e.name} onClick={close}>
          <LuX />
        </button>
      </div>
      <div className="record-toolbar">
        <RecordMeta entry={e} />
        {edit && <SourceButton m={m} entry={e} inspect={inspect} />}
      </div>
      {pocket && (
        <div id={regionId} className="entry-pocket" aria-hidden={!expanded} inert={!expanded}>
          <div>
            {(expanded || retained) && (
              <>
                {!hasMedia && <small>暂无关联素材</small>}
                <EntryResources entry={e} />
                {edit && <AddAttachment entry={e} label="添加附件" />}
              </>
            )}
          </div>
        </div>
      )}
      {actions}
      <RecordProfile
        entry={
          m.system === 'dnd' && e.kind === '怪物' && !e.useCard
            ? { ...e, text: stripHoistedMonsterMeta(e.text ?? '') }
            : e
        }
        entries={entries}
        onOpen={inspect}
      />
      {['人物', '怪物'].includes(e.kind) && <NpcData m={m} e={e} />}
      <NoteFacts m={m} entry={e} inspect={inspect} />
      {e.tags?.map((t) => (
        <em key={t}>{t}</em>
      ))}
      {e.branches?.map((branch, index) => {
        const next = entries.find((n) => n.id === branch.to)
        return (
          next && (
            <button key={'next' + index} className="note-link" onClick={() => inspect(next)}>
              {t('stage.next')} · {next.name}
              <small>{branch.label}</small>
            </button>
          )
        )
      })}
      {related(entries, e).map(({ target, source, index, label }) => (
        <button className="note-link" key={source.id + ':' + index} onClick={() => inspect(target)}>
          {source.id === e.id ? '→' : '←'} {target.name}
          <small>{label}</small>
        </button>
      ))}
    </section>
  )
}
