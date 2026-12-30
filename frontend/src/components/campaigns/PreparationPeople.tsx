import PreparationPerson from './PreparationPerson'
import { names, sourceNames } from './PreparationNames'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { Fields } from './PreparationFields'
import { cancelBtn, inputStyle, submitBtn } from './campaignEditorShared'
import { scope } from './PreparationActions'
import type { Picked } from './PreparationActions'

export default function PreparationPeople({
  view: v,
  initial,
  draft: d,
  edit,
  preview,
  save,
  blocked,
  readOnly,
  frozen,
  task,
  group,
  switchTo,
}: Fields & { task: string; group: string; switchTo: (key: 'scene' | 'people') => void }) {
  const { t } = useTranslation()
  const name = names(v.objects),
    origin = sourceNames(v.candidates)
  const scene = v.objects.find((x) => x.id === preview && x.kind === 'scene')
  const people = v.objects.filter((x) => x.kind === 'person')
  const [reviewVersion, setVersion] = useState<number>()
  const review = reviewVersion === v.revision && !!d.picks?.length
  const summary = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (review) {
      summary.current?.focus({ preventScroll: true })
      summary.current?.scrollIntoView({ block: 'start' })
    }
  }, [review])
  function setReview(value: boolean) {
    setVersion(value ? v.revision : undefined)
  }
  const [person, setPerson] = useState(() => {
    if (d.person || d.personName) return d.person || ''
    if (initial?.kind === 'people') return initial.id ?? ''
    try {
      return sessionStorage.getItem(scope(v) + 'source-person') || ''
    } catch {
      return ''
    }
  })
  function selectPerson(id: string) {
    setPerson(id)
    try {
      sessionStorage.removeItem(scope(v) + 'source-person')
    } catch {
      /* optional */
    }
  }
  const [remove, ask] = useState('')
  const selected = people.find((x) => x.id === (d.person || person))
  const source = v.candidates.find((c) => c.object_id === selected?.id)
  const cast = v.appearances.filter((x) => x.scene === preview)
  const present = (id: string) => cast.some((x) => x.person === id)
  const session = v.sessions.at(-1)
  const options = [
    ...people.map((x) => ({
      id: x.id,
      label: name(x.id),
      identity: v.candidates.find((c) => c.object_id === x.id)?.module_title || '',
      ambiguous: false,
      source: null,
    })),
    ...v.candidates
      .filter((x) => x.kind === 'person' && !x.object_id)
      .map((x) => ({
        id: JSON.stringify(x.source),
        label: x.label,
        identity: [
          x.module_title,
          x.identity,
          origin(x)
            .match(/ · #([a-f0-9-]+)$/i)?.[0]
            .trim(),
        ]
          .filter(Boolean)
          .join(' · '),
        ambiguous: x.ambiguous,
        source: x.source,
      })),
  ]
  const picks = d.picks || []
  const rows = picks.map((p) => ({ ...p, option: options.find((o) => o.id === p.id) }))
  const valid =
    rows.length > 0 &&
    scene &&
    d.scene === scene.id &&
    rows.every((x) => x.option && (!x.option.ambiguous || x.confirmed))
  function change(next: Picked[]) {
    edit({ picks: next, scene: next.length ? preview : undefined })
    setReview(false)
  }

  return (
    <>
      <div
        role="tabpanel"
        hidden={task !== 'cast'}
        id={group + 'cast'}
        aria-labelledby={group + 'cast-tab'}
      >
        {!scene && (
          <div className="hosting-fields">
            <span>{t('prepare.chooseScene')}</span>
            {!readOnly && (
              <button style={cancelBtn} onClick={() => switchTo('scene')}>
                {t('prepare.add')}
              </button>
            )}
          </div>
        )}
        {scene && (
          <div key={preview} className="hosting-fields">
            <h3
              ref={summary}
              hidden={!review && scene.id === v.focus}
              data-review={review}
              tabIndex={-1}
            >
              {name(scene.id)}
            </h3>
            <div className="hosting-fields hosting-session">
              {!review && !!cast.length && (
                <strong>
                  {t('prepare.cast')} · {cast.length}
                </strong>
              )}
              {!review &&
                cast.map((x) => (
                  <div className="hosting-actions" key={x.person}>
                    <strong>{name(x.person)}</strong>
                    {!readOnly &&
                      !picks.length &&
                      (remove === x.person ? (
                        <>
                          <span>{t('prepare.keepPerson')}</span>
                          <button
                            style={cancelBtn}
                            disabled={blocked}
                            onClick={() => {
                              ask('')
                              save({ action: 'remove', target: preview, person: x.person })
                            }}
                          >
                            {t('prepare.confirmRemove')}
                          </button>
                          <button style={cancelBtn} onClick={() => ask('')}>
                            {t('prepare.cancel')}
                          </button>
                        </>
                      ) : (
                        <button style={cancelBtn} onClick={() => ask(x.person)}>
                          {t('prepare.remove')}
                        </button>
                      ))}
                  </div>
                ))}
              {!readOnly && (
                <>
                  {!review && !!options.length && <strong>{t('prepare.candidates')}</strong>}
                  {!review &&
                    options.map((x) => (
                      <label className="hosting-check" key={x.id}>
                        <input
                          type="checkbox"
                          disabled={frozen}
                          checked={picks.some((p) => p.id === x.id)}
                          onChange={(e) =>
                            change(
                              e.target.checked
                                ? [...picks, { id: x.id, label: x.label }]
                                : picks.filter((p) => p.id !== x.id)
                            )
                          }
                        />
                        <span>
                          {x.label} ·{' '}
                          {t(
                            present(x.id)
                              ? 'prepare.present'
                              : x.source
                                ? 'prepare.new'
                                : 'prepare.existing'
                          )}
                          <small style={{ display: 'block', color: 'var(--text-dim)' }}>
                            {x.identity}
                          </small>
                        </span>
                      </label>
                    ))}
                  {!options.length && (
                    <button style={cancelBtn} onClick={() => switchTo('people')}>
                      {t('prepare.quick')}
                    </button>
                  )}
                  {rows.map((x) => (
                    <div key={x.id}>
                      {!x.option && (
                        <button
                          style={cancelBtn}
                          disabled={frozen}
                          onClick={() => change(picks.filter((p) => p.id !== x.id))}
                        >
                          {t('prepare.unpick', { name: x.label })}
                        </button>
                      )}
                      {(!x.option || review) && (
                        <div>
                          {[
                            x.option?.label || x.label,
                            x.option ? x.option.identity : t('prepare.unavailable'),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                      {x.option?.ambiguous && (
                        <label className="hosting-check">
                          <input
                            type="checkbox"
                            disabled={frozen}
                            checked={!!x.confirmed}
                            onChange={(e) =>
                              change(
                                picks.map((p) =>
                                  p.id === x.id ? { ...p, confirmed: e.target.checked } : p
                                )
                              )
                            }
                          />
                          {t('prepare.distinct', { name: x.label })}
                        </label>
                      )}
                    </div>
                  ))}
                  {review && (
                    <strong>
                      {t('prepare.plan', {
                        name: t('prepare.cast'),
                        people: rows.filter((x) => x.option?.source).length,
                        count: rows.filter((x) => !present(x.id)).length,
                      })}
                    </strong>
                  )}
                  {!!rows.length && (
                    <div className="hosting-actions">
                      {review ? (
                        <button
                          style={submitBtn}
                          disabled={blocked || !valid}
                          onClick={() => {
                            setReview(false)
                            save({
                              action: 'cast',
                              target: preview,
                              selections: rows.map((x) =>
                                x.option?.source
                                  ? { source: x.option.source, confirmed: x.confirmed }
                                  : { person: x.id }
                              ),
                            })
                          }}
                        >
                          {t('prepare.confirm')}
                        </button>
                      ) : (
                        <button
                          style={cancelBtn}
                          disabled={!valid || blocked}
                          onClick={() => setReview(true)}
                        >
                          {t('prepare.inspect')}
                        </button>
                      )}
                      <button style={cancelBtn} disabled={frozen} onClick={() => change([])}>
                        {t('prepare.cancel')}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
      <div
        role="tabpanel"
        className="hosting-fields"
        hidden={task !== 'people'}
        id={group + 'people'}
        aria-labelledby={group + 'people-tab'}
      >
        {readOnly && !people.length && <span>{t('prepare.emptyPeople')}</span>}
        {!!people.length && (
          <label>
            {t('prepare.people')} ({people.length})
            <select
              style={inputStyle}
              aria-label={t('prepare.people')}
              value={selected?.id || ''}
              disabled={!!d.person || !!d.personName}
              onChange={(e) => selectPerson(e.target.value)}
            >
              <option value="">{t(readOnly ? 'prepare.choose' : 'prepare.quick')}</option>
              {people.map((x) => (
                <option value={x.id} key={x.id}>
                  {name(x.id)}
                </option>
              ))}
            </select>
          </label>
        )}
        {!readOnly && !selected && !d.person && (
          <PreparationPerson
            key={v.revision}
            view={v}
            draft={d}
            edit={edit}
            save={save}
            blocked={blocked}
            frozen={frozen}
            reuse={(id) => {
              selectPerson(id)
              edit({ personName: undefined })
            }}
          />
        )}
        {selected && (
          <>
            <button
              style={cancelBtn}
              hidden={readOnly}
              disabled={!!d.person || frozen}
              onClick={() => selectPerson('')}
            >
              {t('prepare.quick')}
            </button>
            {source && selected.status === 'linked' && (
              <Link
                onClick={() => {
                  try {
                    sessionStorage.setItem(scope(v) + 'source-person', selected.id)
                  } catch {
                    /* optional */
                  }
                }}
                to={'/prep?module=' + encodeURIComponent(source.source.module_id)}
              >
                {t('prepare.original')} · {origin(source)}
              </Link>
            )}
            {selected.conflict && selected.override !== null && selected.status === 'linked' && (
              <strong role="status">{t('prepare.difference')}</strong>
            )}
            {selected.status === 'unavailable'
              ? t('prepare.unavailable')
              : source && (
                  <div>
                    {t('prepare.base')} · {selected.original_attitude || '—'}
                  </div>
                )}
            <div>
              {t(selected.override !== null ? 'prepare.custom' : 'prepare.inherited')} ·{' '}
              {selected.attitude || '—'}
            </div>
            {!readOnly && (
              <>
                <label>
                  {t('prepare.attitude')}
                  <input
                    style={inputStyle}
                    value={d.attitude ?? selected.attitude}
                    disabled={frozen}
                    onChange={(e) => edit({ person: selected.id, attitude: e.target.value })}
                  />
                </label>
                <div className="hosting-actions">
                  <button
                    style={submitBtn}
                    disabled={blocked || !d.attitude?.trim()}
                    onClick={() =>
                      save({
                        action: 'attitude',
                        person: selected.id,
                        source: source?.source,
                        body: d.attitude,
                      })
                    }
                  >
                    {t('prepare.update')}
                  </button>
                  {source && selected.status === 'linked' && selected.override !== null && (
                    <button
                      style={cancelBtn}
                      disabled={blocked || d.attitude !== undefined}
                      onClick={() =>
                        save({
                          action: 'attitude',
                          person: selected.id,
                          source: source?.source,
                          body: '',
                        })
                      }
                    >
                      {t('prepare.reset')}
                    </button>
                  )}
                  {session && !session.ended && v.place && (
                    <button
                      style={cancelBtn}
                      disabled={blocked}
                      onClick={() =>
                        save({
                          action: 'meet',
                          person: selected.id,
                          source: source?.source,
                          session_id: session.id,
                        })
                      }
                    >
                      {t('prepare.meet', {
                        n: session.number,
                        name: name(v.place),
                      })}
                    </button>
                  )}
                </div>
              </>
            )}
            <strong>{t('prepare.history')}</strong>
            {v.meetings
              .filter((m) => m.person === selected.id)
              .map((m, i) => (
                <div key={m.id || i}>
                  {m.label} · {m.attitude} ·{' '}
                  {name(m.place)
                    ? t('prepare.currentPlace') + ' · ' + name(m.place)
                    : t('prepare.missingPlace')}
                  {m.recorded && Number.isFinite(Date.parse(m.recorded)) && (
                    <time dateTime={m.recorded}> · {new Date(m.recorded).toLocaleString()}</time>
                  )}
                </div>
              ))}
          </>
        )}
      </div>
    </>
  )
}
