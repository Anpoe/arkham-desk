import useIsMobile from '../../hooks/useIsMobile'
import { LuNotebookPen, LuMapPin, LuUsers, LuContact } from 'react-icons/lu'
import { names, sourceNames } from './PreparationNames'
import PreparationPeople from './PreparationPeople'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { cancelBtn, inputStyle, submitBtn } from './campaignEditorShared'
import type { View, Draft, Command } from './PreparationActions'

export type Fields = {
  initial?: import('./PreparationWorkspace').PrepTarget
  view: View
  draft: Draft
  edit: (data: Partial<Draft>) => void
  rememberSource: () => void
  preview: string
  previewAt: (id: string) => void
  save: (cmd: Command) => void
  blocked: boolean
  readOnly: boolean
  frozen: boolean
}
export default function PreparationFields(props: Fields) {
  const { view: v, draft: d, edit, preview, previewAt, save, blocked, readOnly, frozen } = props
  const { t } = useTranslation()
  const editor = useRef<HTMLTextAreaElement>(null)
  const places = v.objects.filter((x) => x.kind === 'place')
  const locations = v.objects.filter((x) => x.kind !== 'person')
  const name = names(v.objects),
    path = name,
    candidateName = sourceNames(v.candidates)
  const shown = locations.find((x) => x.id === preview)
  const parent = shown?.parent || shown?.id
  const options = locations.map((x) => (
    <option key={x.id} value={x.id}>
      {path(x.id)}
    </option>
  ))
  const current = v.sessions.at(-1)
  const origin = v.candidates.find((c) => c.object_id === shown?.id)
  const [source, setSource] = useState('')
  const kind = d.kind || 'place'
  const candidates = v.candidates.filter((c) => c.kind === kind && !c.object_id)
  const availablePlaces = v.candidates.filter((c) => c.kind === 'place' && !c.object_id).length
  const availableScenes = v.candidates.filter((c) => c.kind === 'scene' && !c.object_id).length
  const selected = candidates.find((c) => JSON.stringify(c.source) === source)
  const note = v.notes.find((n) => n.id === d.note)
  const target = d.target ?? ''
  const tasks = ['notes', 'scene', 'cast', 'people'] as const
  type Task = (typeof tasks)[number]
  const [task, setTask] = useState<Task>(
    d.scene
      ? 'cast'
      : d.person || d.personName
        ? 'people'
        : d.label
          ? 'scene'
          : (props.initial?.kind ?? 'notes')
  )
  const group = useId()
  const mobile = useIsMobile()
  const icons = [LuNotebookPen, LuMapPin, LuUsers, LuContact]
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  function switchTo(next: Task) {
    setTask(next)
    refs.current[tasks.indexOf(next)]?.focus()
  }
  return (
    <>
      <div className="prep-layout">
        <div className="prep-rail">
          <div
            role="tablist"
            aria-orientation={mobile ? 'horizontal' : 'vertical'}
            className="prep-tabs"
            aria-label={t('prepare.tasks')}
          >
            {tasks.map((key, index) => {
              const Icon = icons[index]
              return (
                <button
                  key={key}
                  ref={(el) => {
                    refs.current[index] = el
                  }}
                  role="tab"
                  type="button"
                  id={group + key + '-tab'}
                  aria-controls={group + key}
                  aria-selected={task === key}
                  tabIndex={task === key ? 0 : -1}
                  data-task={key}
                  onClick={() => setTask(key)}
                  onKeyDown={(event) => {
                    const dest = (
                      {
                        ArrowLeft: index + 3,
                        ArrowRight: index + 1,
                        ArrowUp: index + 3,
                        ArrowDown: index + 1,
                        Home: 0,
                        End: 3,
                      } as Record<string, number>
                    )[event.key]
                    if (dest !== undefined) {
                      event.preventDefault()
                      switchTo(tasks[dest % 4])
                    }
                  }}
                >
                  <Icon size={16} aria-hidden />
                  {t('prepare.tab' + key)}
                </button>
              )
            })}
          </div>
          <div className="prep-summary">
            {v.focus && (
              <div>
                <span>{t('prepare.focus')}</span>
                <strong>{path(v.focus)}</strong>
              </div>
            )}
            {v.place && (
              <div>
                <span>{t('prepare.party')}</span>
                <strong>{path(v.place)}</strong>
              </div>
            )}
          </div>
        </div>
        <div className="prep-content hosting-fields">
          <div
            role="tabpanel"
            className="hosting-fields"
            id={group + 'notes'}
            aria-labelledby={group + 'notes-tab'}
            hidden={task !== 'notes'}
          >
            {!readOnly && (
              <div className="hosting-fields">
                <label>
                  {t(d.note ? 'prepare.edit' : 'prepare.note')}
                  <textarea
                    ref={editor}
                    style={inputStyle}
                    rows={3}
                    disabled={frozen}
                    value={d.text || ''}
                    onChange={(e) => edit({ text: e.target.value })}
                  />
                </label>
                <div className="hosting-actions">
                  {!!locations.length && (
                    <select
                      style={{ ...inputStyle, width: 'auto', flex: 1 }}
                      aria-label={t('prepare.category')}
                      value={target}
                      disabled={frozen}
                      onChange={(e) => edit({ target: e.target.value, text: d.text || '' })}
                    >
                      <option value="">{t('prepare.loose')}</option>
                      {options}
                    </select>
                  )}
                  <button
                    style={submitBtn}
                    disabled={
                      blocked ||
                      !d.text?.trim() ||
                      !!(d.note && !note) ||
                      !!(target && !name(target))
                    }
                    onClick={() =>
                      save({
                        action: 'note',
                        note_id: d.note,
                        target: target || null,
                        body: d.text,
                      })
                    }
                  >
                    {t('prepare.save')}
                  </button>
                </div>
              </div>
            )}
            {target && (
              <strong>
                {t('prepare.category')} · {path(target)}
              </strong>
            )}
            {v.notes.map((n) => (
              <div key={n.id} className="prep-entry">
                <strong>{path(n.target) || t('prepare.loose')}</strong>
                <div>{n.body}</div>
                {!readOnly && (
                  <button
                    style={cancelBtn}
                    disabled={frozen || d.text !== undefined}
                    onClick={() => {
                      edit({ text: n.body, note: n.id, target: n.target || '' })
                      editor.current?.focus()
                    }}
                  >
                    {t('prepare.edit')}
                  </button>
                )}
              </div>
            ))}

            {readOnly && !v.notes.length && <p>{t('prepare.noNotes')}</p>}
          </div>
          {(task === 'cast' || task === 'scene') && (
            <div className="hosting-fields prep-select">
              {!!locations.length && (
                <>
                  <label>
                    {t('prepare.preview')}
                    <select
                      style={inputStyle}
                      disabled={!!d.picks?.length}
                      value={shown?.id || ''}
                      onChange={(e) => previewAt(e.target.value)}
                    >
                      <option value="">{t('prepare.choose')}</option>
                      {options}
                    </select>
                  </label>
                  {shown && task === 'scene' && shown.id !== v.focus && (
                    <strong>{path(shown.id)}</strong>
                  )}
                  {shown && task === 'scene' && (
                    <div key={preview} className="hosting-actions hosting-session">
                      {origin && shown.status === 'linked' && (
                        <Link
                          onClick={props.rememberSource}
                          to={'/prep?module=' + encodeURIComponent(origin.source.module_id)}
                        >
                          {t('prepare.original')} · {origin.module_title} / {origin.label}
                        </Link>
                      )}
                      {shown.status === 'unavailable' && t('prepare.unavailable')}
                      {!readOnly && (
                        <>
                          <button
                            style={cancelBtn}
                            disabled={blocked}
                            onClick={() =>
                              save({
                                action: 'focus',
                                target: preview === v.focus ? null : preview,
                              })
                            }
                          >
                            {t(preview === v.focus ? 'prepare.clear' : 'prepare.set')}
                          </button>
                          {current && !current.ended && parent && parent !== v.place && (
                            <button
                              style={cancelBtn}
                              disabled={blocked}
                              onClick={() =>
                                save({ action: 'arrive', target: parent, session_id: current.id })
                              }
                            >
                              {t('prepare.arrive', { name: name(parent), n: current.number })}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          <div
            role="tabpanel"
            className="hosting-fields"
            id={group + 'scene'}
            aria-labelledby={group + 'scene-tab'}
            hidden={task !== 'scene'}
          >
            {!locations.length && (
              <span>
                {availablePlaces || availableScenes
                  ? t('desk.available', { places: availablePlaces, scenes: availableScenes })
                  : t('prepare.noPlaces')}
              </span>
            )}
            {shown?.kind === 'scene' && (
              <button style={cancelBtn} onClick={() => switchTo('cast')}>
                {t('prepare.cast')}
              </button>
            )}
            {!readOnly && (
              <details
                open={
                  d.label !== undefined || (!locations.length && !!availablePlaces) || undefined
                }
              >
                <summary>{t('prepare.add')}</summary>
                <div className="hosting-fields hosting-session">
                  <div className="hosting-actions">
                    {(['place', 'scene'] as const).map((k) => (
                      <button
                        style={cancelBtn}
                        key={k}
                        aria-pressed={k === kind}
                        disabled={frozen || (k === 'scene' && !places.length)}
                        onClick={() => {
                          setSource('')
                          edit({ kind: k, parent })
                        }}
                      >
                        {t('prepare.' + k)}
                      </button>
                    ))}
                  </div>
                  {kind === 'scene' && (
                    <label>
                      {t('prepare.parent')}
                      <select
                        style={inputStyle}
                        value={d.parent || ''}
                        disabled={frozen}
                        onChange={(e) => edit({ parent: e.target.value })}
                      >
                        <option value="">{t('prepare.choose')}</option>
                        {places.map((x) => (
                          <option key={x.id} value={x.id}>
                            {path(x.id)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {kind === 'scene' && d.parent && <strong>{path(d.parent)}</strong>}
                  {!!candidates.length && (
                    <label>
                      {t('prepare.from')}
                      <select
                        style={inputStyle}
                        disabled={frozen || !!d.label}
                        value={selected ? source : ''}
                        onChange={(e) => setSource(e.target.value)}
                      >
                        <option value="">{t('prepare.manual')}</option>
                        {candidates.map((c) => (
                          <option key={JSON.stringify(c.source)} value={JSON.stringify(c.source)}>
                            {candidateName(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {selected && <strong>{candidateName(selected)}</strong>}
                  {!selected && (
                    <label>
                      {t('prepare.name')}
                      <input
                        style={inputStyle}
                        disabled={frozen}
                        value={d.label || ''}
                        onChange={(e) => edit({ label: e.target.value })}
                      />
                    </label>
                  )}
                  <button
                    style={cancelBtn}
                    disabled={
                      blocked ||
                      (!selected && !d.label?.trim()) ||
                      (kind === 'scene' && !places.some((p) => p.id === d.parent))
                    }
                    onClick={() =>
                      save({
                        action: kind,
                        target: kind === 'scene' ? d.parent : undefined,
                        ...(selected ? { source: selected.source } : { label: d.label }),
                      })
                    }
                  >
                    {t(kind === 'place' ? 'prepare.addPlace' : 'prepare.addScene')}
                  </button>
                </div>
              </details>
            )}
          </div>
          <PreparationPeople {...props} task={task} group={group} switchTo={switchTo} />
        </div>
      </div>
    </>
  )
}
