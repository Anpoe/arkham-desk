import Checks from './StageChecks'
import { useState, useRef } from 'react'
import { Clip, PlanProvider } from '../../views/table/SceneResources'
import EntryDialog from '../../views/table/EntryDialog'
import { subject, type Change } from './fieldState'
import type { Request } from './FieldDialog'
import { cancelBtn } from './campaignEditorShared'
import { useTranslation } from 'react-i18next'
import {
  LuArrowRight,
  LuGift,
  LuStore,
  LuMessageCircle,
  LuBookOpen,
  LuChevronRight,
  LuMapPin,
  LuPackage,
  LuUsers,
  LuRoute,
  LuSwords,
  LuNotebookPen,
  LuSearch,
  LuScroll,
  LuClock3,
} from 'react-icons/lu'
import { splitSceneSections } from '../../views/table/sceneReading'
import type { Entry } from '../../views/table/store'
import type { Scene, SceneDetail } from './stageModel'

const icons = {
  people: LuUsers,
  threats: LuSwords,
  objects: LuPackage,
  clues: LuSearch,
  rules: LuBookOpen,
  other: LuScroll,
}
type ReadProps = {
  current: Map<string, Change>
  onPerson?: (entry: Entry) => void
  past?: Change[]
  act?: (request: Request) => void
  live: boolean
  scene: Scene
  detail: SceneDetail
  rows: Scene[]
  choose: (s: Scene) => void
}
export default function StageReading({
  act,
  current,
  past = [],
  onPerson,
  live,
  scene,
  detail,
  rows,
  choose,
}: ReadProps) {
  const { t } = useTranslation()
  const [trail, pin] = useState<Entry[]>([])
  const handoff = useRef<Entry | undefined>(undefined)
  const nextAction = useRef<Request | undefined>(undefined)
  function inspect(e: Entry) {
    pin((old) => [...old.filter((r) => r.id !== e.id), e])
  }
  const { bundle, notes, cast } = detail
  const { entry } = scene
  const parts = splitSceneSections(entry.text || '')
  const extra = parts.slice(parts[0]?.label ? 0 : 1)
  const people = cast.flatMap(({ person, purpose }) => {
    if (!person) return []
    const source = person.source
    const found =
      source && source.module_id === scene.module?.id
        ? scene.module?.entries.find((e) => e.id === source.entry_id)
        : null
    const more = [purpose, person.attitude, found?.text].filter(Boolean).join('\n\n')
    return [{ ...found, id: found?.id ?? person.id, kind: '人物', name: person.label, text: more }]
  })
  const source = scene.module ?? {
    id: 'local',
    title: scene.entry.name,
    system: 'coc' as const,
    entries: people,
  }
  const dialog = trail.length > 0 && (
    <EntryDialog
      m={source}
      cards={trail}
      inspect={inspect}
      remove={(e) => pin(trail.filter((x) => x.id !== e.id))}
      close={() => {
        pin([])
        if (handoff.current) onPerson?.(handoff.current)
        handoff.current = undefined
        if (nextAction.current) act?.(nextAction.current)
        nextAction.current = undefined
      }}
      actions={(e, close) => {
        const target = subject(scene, e)
        const saved = current.get(target.key)
        const earlier = past.filter((r) => r.key === target.key && r !== saved).reverse()
        function launch(request: Request) {
          nextAction.current = request
          close()
        }
        return (
          <>
            {saved && (
              <div className="desk-prior">
                {t('desk.prior')} · {saved.result}
                {saved.detail && <p>{saved.detail}</p>}
                {!!earlier.length && (
                  <details className="stage-fold">
                    <summary>
                      {t('desk.rawLog')} · {earlier.length}
                    </summary>
                    {earlier.map((r, i) => (
                      <p key={i}>
                        {r.scene_name} · {r.result}
                      </p>
                    ))}
                  </details>
                )}
              </div>
            )}
            {act && (
              <div className="desk-row entry-actions">
                <button type="button" style={cancelBtn} onClick={() => launch({ subject: target })}>
                  {e.kind === '怪物' ? (
                    <LuSwords />
                  ) : target.category === 'item' ? (
                    <LuPackage />
                  ) : (
                    <LuMessageCircle />
                  )}
                  {t(
                    e.kind === '怪物'
                      ? 'desk.monsterAction'
                      : target.category === 'item'
                        ? 'desk.itemAction'
                        : e.kind === '人物'
                          ? 'desk.personAction'
                          : 'desk.change'
                  )}
                </button>
                {e.kind === '人物' && (
                  <>
                    <button
                      type="button"
                      style={cancelBtn}
                      onClick={() => launch({ subject: target, action: 'gift' })}
                    >
                      <LuGift />
                      {t('desk.state.gift')}
                    </button>
                    <button
                      type="button"
                      style={cancelBtn}
                      onClick={() => launch({ trade: true, vendor: target })}
                    >
                      <LuStore />
                      {t('desk.trade')}
                    </button>
                  </>
                )}
                {onPerson && e.kind === '人物' && (
                  <button
                    type="button"
                    style={cancelBtn}
                    onClick={() => {
                      handoff.current = e
                      close()
                    }}
                  >
                    {t('hostRefs.meet')}
                  </button>
                )}
                {(e.kind === '怪物' || e.kind === '人物') && (
                  <button
                    type="button"
                    style={cancelBtn}
                    onClick={() => launch({ battle: true, subject: target })}
                  >
                    <LuSwords />
                    {t('desk.battle')}
                  </button>
                )}
              </div>
            )}
          </>
        )
      }}
    />
  )
  const refButton = (e: Entry) => (
    <button type="button" className="stage-ref" key={e.id} onClick={() => inspect(e)}>
      {e.name}
      <Clip id={e.id} />
      {current.has(subject(scene, e).key) && (
        <small>{current.get(subject(scene, e).key)?.result}</small>
      )}
      <LuChevronRight size={14} />
    </button>
  )
  const events = bundle.eventLanes.flatMap((l) => l.events)
  const hasMore = !!(
    extra.length ||
    bundle.locations.length ||
    bundle.entityGroups.some((g) => g.key !== 'people') ||
    bundle.branches.length
  )
  const groups = bundle.entityGroups.map((g) => ({
    ...g,
    items: g.items.filter(
      ({ entry: e }) =>
        g.key !== 'people' ||
        !cast.some(
          ({ person: p }) =>
            p?.source?.module_id === scene.module?.id && p?.source?.entry_id === e.id
        )
    ),
  }))
  const branches = bundle.branches.map(({ to, label }) => ({
    target: rows.find((r) => r.module?.id === scene.module?.id && r.entry.id === to.id),
    to,
    label,
  }))
  const references = (
    <div className="stage-support">
      {' '}
      {extra.length > 0 && (
        <section className="desk-extras">
          {extra.map((s, i) => (
            <div className="stage-paragraph" key={i}>
              {s.label && (
                <h3>
                  <LuScroll />
                  {s.label.replace(/[：:]$/, '')}
                </h3>
              )}
              {live ? (
                <div className="desk-options">
                  {s.body
                    .split(/\r?\n/)
                    .filter((x) => x.trim())
                    .map((line, index) => {
                      const copy = line.replace(/^[-*•]\s*/, '')
                      const split = copy.match(/^(.{1,24}?)[：:]\s*(.+)$/)
                      return split ? (
                        <details className="stage-fold" key={index}>
                          <summary>
                            <b>{split[1]}</b>
                            <LuChevronRight size={15} />
                          </summary>
                          <p>{split[2]}</p>
                        </details>
                      ) : (
                        <p key={index}>{copy}</p>
                      )
                    })}
                </div>
              ) : (
                <p>{s.body}</p>
              )}
            </div>
          ))}
        </section>
      )}
      {bundle.locations.length > 0 && (
        <section className="stage-facts">
          <h3>
            <LuMapPin />
            {t('prepare.place')}
          </h3>
          <div>{bundle.locations.map(refButton)}</div>
        </section>
      )}
      {groups
        .filter((g) => g.key !== 'people' && g.items.length > 0)
        .map((g) => {
          const Icon = icons[g.key as keyof typeof icons] ?? LuBookOpen
          return (
            <section key={g.key} data-group={g.key} className="stage-facts">
              <h3>
                <Icon />
                {t('stage.' + g.key)}
              </h3>
              <div>{g.items.map((x) => refButton(x.entry))}</div>
            </section>
          )
        })}
      {branches.length > 0 && (
        <section className="stage-branches">
          <h3>
            <LuRoute />
            {t('stage.paths')}
          </h3>
          {branches.map(({ target, to, label }, i) => (
            <button type="button" key={i} onClick={() => (target ? choose(target) : inspect(to))}>
              <span>{label}</span>
              <b>
                {to.name}
                <LuArrowRight size={16} />
              </b>
            </button>
          ))}
        </section>
      )}
    </div>
  )
  return (
    <PlanProvider key={source.id} m={source}>
      <div className="stage-read">
        {dialog}
        {notes.length > 0 && (
          <section>
            <h3>
              <LuNotebookPen />
              {t('prepare.note')}
            </h3>
            {notes.map((n) => (
              <p key={n.id}>{n.body}</p>
            ))}
          </section>
        )}
        {people.length > 0 && (
          <section className="stage-facts">
            <h3>
              <LuUsers />
              {t('prepare.cast')}
            </h3>
            <div>{people.map(refButton)}</div>
          </section>
        )}
        {groups
          .filter((g) => g.key === 'people' && g.items.length)
          .map((g) => (
            <section key={g.key} data-group={g.key} className="stage-facts">
              <h3>
                <LuUsers />
                {t('stage.people')}
              </h3>
              <div>{g.items.map((x) => refButton(x.entry))}</div>
            </section>
          ))}
        {entry.disclosure && (
          <Checks
            text={entry.disclosure}
            onRecord={
              act
                ? (name, i) =>
                    act({
                      subject: { name, key: 'check:' + scene.key + ':' + i, category: 'check' },
                    })
                : undefined
            }
          />
        )}
        {events.length > 0 && (
          <section className="stage-events">
            <h3>
              <LuClock3 />
              {t('stage.events')}
            </h3>
            {events.map(({ entry: e }, i) => (
              <button type="button" key={e.id} onClick={() => inspect(e)}>
                <span>
                  {e.order != null && events[i - 1]?.entry.order === e.order
                    ? t('stage.parallel')
                    : String(e.order ?? i + 1).padStart(2, '0')}
                </span>
                {e.name}
                <Clip id={e.id} />
                <LuChevronRight size={15} />
              </button>
            ))}
          </section>
        )}
        {hasMore &&
          (live ? (
            references
          ) : (
            <details className="stage-fold stage-more">
              <summary>
                {t('stage.more')}
                <LuChevronRight size={16} />
              </summary>
              {references}
            </details>
          ))}
      </div>
    </PlanProvider>
  )
}
