import CampaignAbout from './CampaignAbout'
import Markdown from 'react-markdown'
import WikiMarkdown from './WikiMarkdown'
import SceneList from './StageDirectory'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  LuMapPin,
  LuList,
  LuChevronLeft,
  LuChevronRight,
  LuBookmark,
  LuFeather,
  LuNotebookPen,
  LuClock3,
  LuCompass,
  LuPlay,
} from 'react-icons/lu'
import { client } from '../../api'
import { splitSceneSections } from '../../views/table/sceneReading'
import type { ScenePlan } from '../../views/table/scenePlans'
import type { Attachment } from '../../views/table/moduleResources'
import type { Entry } from '../../views/table/store'
import { CampaignTables } from '../../views/table/CampaignTables'
import CharacterDialog from '../characters/CharacterDialog'
import { read as readPrep, type View } from './PreparationActions'
import { names } from './PreparationNames'
import {
  scope,
  stamp,
  stageScenes,
  sceneDetail,
  restoreScene,
  type Host,
  type Scene,
  type StageResponse,
} from './stageModel'
import LegacyMarks from './LegacyMarks'
import ConnectionPanel from './ConnectionPanel'
import CampaignHistory from './CampaignHistory'
import EpisodePicker from './EpisodePicker'
import SessionDesk from './SessionDesk'
import type { Save } from './fieldState'
import './sessionDesk.css'
import StageArt, { type Cover } from './StageArt'
import LinkPreparedModule from './LinkPreparedModule'
import './campaignStage.css'

type Props = {
  data: Host
  save?: Save
  name: string
  description?: string
  cover?: Cover
  live: boolean
  disabled: boolean
  canWrite: boolean
  refresh: () => Promise<void>
  play: ReactNode
  goTo?: (value: import('./PreparationWorkspace').PrepTarget) => void
  prepare: ReactNode
  log: ReactNode
  tools: ReactNode
  history: ReactNode
  returns: ReactNode
  back: ReactNode
}
type Files = { stage: StageResponse; prep: View }
async function fetchFiles(data: Host) {
  const campaign_id = data.campaign_id
  const raw = await client.get('/campaigns/{campaign_id}/hosting/stage', { path: { campaign_id } })
  const prep = await readPrep(campaign_id)
  if (
    [raw, prep].some(
      (v) =>
        v.actor !== data.actor ||
        v.generation !== data.generation ||
        v.campaign_id !== campaign_id ||
        v.revision !== data.revision
    )
  )
    throw Error('Stale campaign')
  // Stage omits nulls and never returns document bodies, model settings or supplied URLs.
  function attachments(items: (typeof raw.modules)[number]['assets']): Attachment[] {
    return (items ?? []).flatMap((a) =>
      ['map', 'gallery', 'token', 'audio', 'model', 'book'].includes(a.kind)
        ? [
            {
              id: a.id,
              title: a.title ?? '',
              kind: a.kind as Attachment['kind'],
              page: a.page ?? undefined,
              category: a.category ?? undefined,
              entryId: a.entryId ?? undefined,
              public: a.public ?? undefined,
            },
          ]
        : []
    )
  }
  const stage: StageResponse = {
    ...raw,
    modules: raw.modules.map((m) => ({
      id: m.id,
      title: m.title ?? '',
      templates: m.templates ?? undefined,
      system: m.system === 'dnd' ? 'dnd' : 'coc',
      entries: (m.entries ?? []).map((e) => ({ ...e, text: e.text ?? '' }) as Entry),
      assets: attachments(m.assets),
      resources: attachments(m.resources ?? undefined),
      scenePlans: (m.scenePlans ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind as ScenePlan['kind'],
        entries: p.entries,
        media: p.media,
        related: [],
        trigger: '',
        mapVersion: p.mapVersion ?? undefined,
        units: (p.units as ScenePlan['units']) ?? undefined,
        panel: p.panel ? ({ ...p.panel, schema: 1 } as ScenePlan['panel']) : undefined,
      })),
    })),
  }
  return { stage, prep }
}

export default function CampaignStage({
  data,
  name,
  description,
  save,
  cover,
  live,
  disabled,
  canWrite,
  refresh,
  play,
  prepare,
  goTo,
  log,
  tools,
  history,
  returns,
  back,
}: Props) {
  const { t } = useTranslation()
  const latest = data.sessions.at(-1)
  const running = !!latest && !latest.ended
  const [files, setFiles] = useState<Files>()
  const [failed, fail] = useState(false)
  const [linkedNow, acknowledge] = useState(false)
  useEffect(() => {
    if (!linkedNow) return
    const timer = window.setTimeout(() => acknowledge(false), 3200)
    return () => window.clearTimeout(timer)
  }, [linkedNow])
  const [preview, select] = useState('')
  const [chooser, open] = useState(false)
  const [reading, setReading] = useState(false)
  const [storageFailed, storageError] = useState(false)
  const [shown, setShown] = useState<{ session: string; key: string }>()
  const root = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const journal = useRef<HTMLDivElement>(null)
  const headingId = useId()
  const markerKey = latest ? stamp(data, latest.id) : ''
  const [bookmark, remember] = useState<{ id: string; key: string | null }>()
  const stored = useMemo(() => {
    if (!markerKey) return null
    if (bookmark?.id === markerKey) return bookmark.key
    try {
      return localStorage.getItem(markerKey)
    } catch {
      return null
    }
  }, [markerKey, bookmark])
  const id = scope(data)

  useEffect(() => {
    let current = true
    void fetchFiles(data)
      .then((result) => {
        if (current) {
          setFiles(result)
          fail(false)
        }
      })
      .catch(() => {
        if (current) {
          setFiles(undefined)
          fail(true)
        }
      })
    return () => {
      current = false
    }
  }, [data, live])
  const allowed =
    files &&
    scope(files.stage) === id &&
    files.stage.modules.every((m) => data.sources.some((s) => s.module_id === m.id))
      ? files
      : undefined
  const prep = allowed?.prep
  const rows = useMemo(() => stageScenes(allowed?.stage.modules ?? [], prep), [allowed, prep])
  const { pick: suggested, marker, plan } = restoreScene(rows, stored, data.focus, running)
  const atParty = data.place
    ? rows.filter(
        (r) => r.local && prep?.objects.some((o) => o.id === r.local && o.parent === data.place)
      )
    : []
  const pick = atParty.find((r) => r === marker) ?? atParty[0] ?? suggested
  const selected = rows.find(
    (r) => r.key === (live ? (shown?.session === latest?.id ? shown?.key : '') : preview)
  )
  const scene = selected ?? pick
  const detail = useMemo(() => (scene ? sceneDetail(scene, prep) : undefined), [scene, prep])
  const display = names(data.objects)
  const lastNote = data.records
    .filter((n) => n.session_id === latest?.id && n.kind !== 'task')
    .at(-1)
  const recent =
    latest?.summary ||
    (lastNote?.change ? [lastNote.change.name, lastNote.change.result].join(' · ') : lastNote?.body)
  const tasks = live ? [] : data.records.filter((r) => r.kind === 'task' && !r.completed_in)
  const globalNotes = prep?.notes.filter((n) => !n.target) ?? []
  const linked = !!data.sources.length
  const blank =
    !linked && !data.objects.length && !latest && !prep?.notes.length && !failed && !!allowed
  const intro = blank && !live && !scene
  const viewing = !live && scene && scene !== pick
  const ctrl = canWrite ? (
    <LinkPreparedModule
      cid={data.campaign_id}
      actor={data.actor}
      campaignName={name}
      primary={blank}
      disabled={disabled}
      onLinked={() => {
        select('')
        acknowledge(true)
        void refresh().then(focusScene)
      }}
    />
  ) : null
  const showFocus = !!data.focus && (live || scene !== plan || viewing || scene === marker)
  const previous = latest && !latest.ended ? data.sessions.at(-2) : undefined
  const previousNote =
    previous && data.records.filter((r) => r.session_id === previous.id && r.kind !== 'task').at(-1)
  const prior =
    previous?.summary ||
    (previousNote?.change
      ? [previousNote.change.name, previousNote.change.result].join(' · ')
      : previousNote?.body)
  const showSummary =
    !!prior || live || !!tasks.length || showFocus || !!data.place || !!latest?.plan || !!recent
  function savePosition(row: Scene) {
    if (!running || !latest) return
    setShown({ session: latest.id, key: row.key })
    if (!canWrite) return
    remember({ id: markerKey, key: row.key })
    try {
      localStorage.setItem(markerKey, row.key)
      storageError(false)
    } catch {
      storageError(true)
    }
  }
  function focusScene() {
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true })
      if ((root.current?.getBoundingClientRect().top ?? 0) < -15)
        root.current?.scrollIntoView({ block: 'start' })
    })
  }
  function choose(row: Scene) {
    acknowledge(false)
    if (live) savePosition(row)
    else select(row.key)
    focusScene()
  }
  const wasLive = useRef(live)
  const starting = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!live) {
      if (wasLive.current) {
        // Ending a session adds a review link below the fold. Return to the
        // overview and its primary action rather than following that new link.
        requestAnimationFrame(() => {
          const node = root.current
          if (!node) return
          node.querySelector<HTMLButtonElement>('[data-start]')?.focus({ preventScroll: true })
          const main = node.closest('main')
          if (main) main.scrollTop = 0
          if (node.getBoundingClientRect().top < 0) node.scrollIntoView({ block: 'start' })
        })
      }
      wasLive.current = false
      return
    }
    if (wasLive.current || !allowed || !latest) return
    wasLive.current = true
    acknowledge(false)
    const target = rows.find((r) => r.key === starting.current) ?? pick
    starting.current = undefined
    select('')
    if (target && (!stored || marker)) savePosition(target)
    focusScene()
    // Only entering a session creates a local reading marker. Refresh and preview never do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, allowed, latest?.id])
  const first = scene ? splitSceneSections(scene.entry.text || '')[0] : undefined
  const excerpt = first && !first.label ? first.body : ''
  const caption = live
    ? t('stage.sceneNumber', { n: scene?.index })
    : viewing
      ? t('stage.preview')
      : marker && marker === scene
        ? t('stage.stopped')
        : plan && scene === plan
          ? t('prepare.focus')
          : t('stage.suggest')
  const openList = (
    <button type="button" className="stage-link stage-open" onClick={() => open(true)}>
      <LuList size={17} />
      {t('stage.directory')}
    </button>
  )
  const art = detail?.photos ?? []
  const banner = scene?.module ? undefined : cover
  const tag = latest ? t(running ? 'hosting.active' : 'hosting.ended', { n: latest.number }) : null
  const label = scene
    ? scene.entry.name
    : failed
      ? t('stage.loadError')
      : blank
        ? name
        : live
          ? t('stage.manual')
          : linked
            ? t('stage.linked')
            : t('prepare.tasks')
  const meta = showSummary && (
    <div className="stage-summary">
      {prior && (
        <details className="stage-fold">
          <summary>
            {t('desk.lastLog')} · {prior.slice(0, 48)}
            {prior.length > 48 ? '…' : ''}
          </summary>
          <p>{prior}</p>
        </details>
      )}
      {(data.place || live) && (
        <div>
          <span>{t('prepare.party')}</span>
          {live && goTo && canWrite ? (
            <button
              className="stage-link"
              type="button"
              disabled={disabled}
              onClick={() => goTo({ kind: 'scene', id: scene?.local ?? data.place ?? undefined })}
            >
              {data.place ? display(data.place) : t('hosting.place')} <LuChevronRight size={15} />
            </button>
          ) : (
            <b>{data.place ? display(data.place) : t('hosting.place')}</b>
          )}
        </div>
      )}
      {showFocus && data.focus && (
        <div>
          <span>{t('prepare.focus')}</span>
          <b>{display(data.focus)}</b>
        </div>
      )}
      {recent && (
        <div>
          <span>{t('stage.recent')}</span>
          <p>{recent}</p>
        </div>
      )}
      {!!tasks.length && (
        <details className="stage-fold stage-tasks">
          <summary>
            {t('hosting.todo')} · {tasks.length}
            <LuChevronRight size={16} />
          </summary>
          {tasks.map((task) => (
            <p key={task.id}>{task.body}</p>
          ))}
        </details>
      )}
      {latest?.plan && (
        <div>
          <span>{t('hosting.plan')}</span>
          <p>{latest.plan}</p>
        </div>
      )}
    </div>
  )
  return (
    <div
      ref={root}
      className={'campaign-stage' + (live ? ' stage-running' : '')}
      data-stage={linked ? 'linked' : 'free'}
    >
      {tools}
      {linkedNow && !failed && allowed?.stage.modules.length && !live ? (
        <span role="status" className="stage-state">
          {t('stage.linkDone')}
        </span>
      ) : null}
      {failed && (
        <div role="alert">
          {t('stage.loadError')}{' '}
          <button className="stage-link" onClick={() => void refresh()}>
            {t('hosting.refresh')}
          </button>
        </div>
      )}
      {!!allowed?.stage.unavailable.length && (
        <div role="alert">
          {t('stage.unavailable')}{' '}
          <button className="stage-link" onClick={() => void refresh()}>
            {t('hosting.refresh')}
          </button>
        </div>
      )}
      {stored && allowed && !marker && <div role="status">{t('stage.lost')}</div>}
      {storageFailed && <div role="alert">{t('stage.memory')}</div>}
      {live && (
        <div className="stage-toolbar">
          {back}
          <strong>
            <LuPlay size={15} />
            {tag}
          </strong>
          {rows.length > 0 && openList}
          {canWrite && <CampaignTables key={data.campaign_id} campaign={String(data.campaign_id)} modules={allowed?.stage.modules ?? []} scene={scene} />}
          <button
            className="stage-link stage-note-jump"
            onClick={() => {
              journal.current?.querySelector('textarea')?.focus()
              journal.current?.scrollIntoView({ block: 'start' })
            }}
          >
            <LuNotebookPen size={16} />
            {t('hosting.note')}
          </button>
          {prepare}
        </div>
      )}
      <div className="stage-layout">
        <div className="stage-body">
          {!allowed && !failed ? (
            <div role="status" className="stage-loading">
              {t('hosting.pickLoading')}
            </div>
          ) : (
            <section
              className={
                'stage-hero' +
                (blank ? ' stage-blank' : '') +
                (live && !scene && !linked ? ' stage-free' : '')
              }
              aria-labelledby={headingId}
            >
              {(scene || banner) && (
                <StageArt
                  key={JSON.stringify([id, scene?.key])}
                  storageKey={'arkham:stage-art:' + JSON.stringify([id, scene?.key])}
                  number={scene?.index}
                  editable={canWrite}
                  modules={allowed?.stage.modules ?? []}
                  photos={art}
                  cover={banner}
                  title={scene?.entry.name || name}
                />
              )}
              <div className="stage-heading">
                <div className="desk-heading-copy">
                  <div className="stage-kicker">
                    {!live && tag && <strong>{tag}</strong>}
                    {scene && (
                      <span title={marker === scene ? t('stage.local') : undefined}>
                        {marker === scene ? <LuBookmark size={15} /> : <LuCompass size={16} />}
                        {caption}
                      </span>
                    )}
                  </div>
                  <h2 id={headingId} ref={title} tabIndex={-1} className="focus-target">
                    {(intro && description) ||
                    (scene && (label.length > 6 || excerpt || (detail?.place?.length ?? 0) > 6)) ? (
                      <button
                        type="button"
                        className="stage-read-title"
                        onClick={() => setReading(true)}
                        aria-haspopup="dialog"
                        aria-label={label + ' · ' + t('desk.details')}
                      >
                        <span>{label}</span>
                        <LuChevronRight size={16} />
                      </button>
                    ) : (
                      label
                    )}
                  </h2>
                  {intro && description && (
                    <div className="stage-intro-preview">
                      <Markdown
                        allowedElements={['strong', 'em', 'p']}
                        unwrapDisallowed
                        components={{ p: ({ children }) => <span>{children} </span> }}
                      >
                        {description}
                      </Markdown>
                    </div>
                  )}
                  {detail?.place && (
                    <span className="stage-place">
                      <LuMapPin size={15} />
                      <span>{detail.place}</span>
                    </span>
                  )}
                  {excerpt && excerpt.length > 155 ? (
                    <details className="stage-fold stage-full">
                      <summary>
                        {excerpt.slice(0, 112)}… <LuChevronRight size={15} />
                      </summary>
                      <p>{excerpt.slice(112)}</p>
                    </details>
                  ) : (
                    excerpt && <p className="stage-excerpt">{excerpt}</p>
                  )}
                  {!scene && linked && !failed && !allowed?.stage.unavailable.length && (
                    <p>{t('stage.noScene')}</p>
                  )}
                </div>
                {live && scene && rows.length > 1 && (
                  <div className="stage-pager">
                    <button
                      type="button"
                      className="stage-link"
                      disabled={scene.index <= 1}
                      onClick={() => choose(rows[scene.index - 2])}
                    >
                      <LuChevronLeft size={16} aria-hidden="true" />
                      {t('stage.prev')}
                    </button>
                    <span aria-live="polite">
                      {scene.index} / {rows.length}
                    </span>
                    <button
                      type="button"
                      className="stage-link"
                      disabled={scene.index >= rows.length}
                      onClick={() => choose(rows[scene.index])}
                    >
                      {t('stage.next')}
                      <LuChevronRight size={16} />
                    </button>
                  </div>
                )}
                {!live && (
                  <div
                    className="hosting-actions stage-primary"
                    onClickCapture={(e) => {
                      if ((e.target as Element).closest('[data-start]'))
                        starting.current = running || data.place ? pick?.key : scene?.key
                    }}
                  >
                    {blank && ctrl}
                    {play}
                    {rows.length > 0 && openList}
                    {prepare}
                  </div>
                )}
              </div>
            </section>
          )}
          {!live && meta}
          {!live && log}
          <div className={'stage-bottom' + (!live && rows.length ? ' has-list' : '')}>
            {!live && !!rows.length && (
              <nav className="stage-index" aria-label={t('stage.directory')}>
                <h3>
                  <LuList />
                  {t('stage.directory')}
                  <span>{rows.length}</span>
                </h3>
                <SceneList rows={rows} pick={scene} choose={choose} />
              </nav>
            )}
            <div className="stage-detail">
              <SessionDesk
                key={live ? latest?.id : 'overview'}
                data={data}
                onPerson={
                  goTo && data.place && prep?.objects.some((o) => o.kind === 'person')
                    ? (entry) => {
                        const person = prep?.objects.find(
                          (o) =>
                            o.kind === 'person' &&
                            (o.id === entry.id ||
                              (o.source?.module_id === scene?.module?.id &&
                                o.source?.entry_id === entry.id))
                        )
                        goTo({ kind: 'people', id: person?.id })
                      }
                    : undefined
                }
                scene={scene}
                detail={detail}
                rows={rows}
                live={live}
                choose={choose}
                save={save}
                disabled={disabled}
              />
              <CampaignHistory
                key={data.campaign_id}
                data={data}
                scene={scene?.local}
                sceneKey={scene?.key}
              />
              {globalNotes.length > 0 && (
                <details className="stage-fold">
                  <summary>
                    <LuFeather size={16} />
                    {t('stage.loose')} · {globalNotes.length}
                  </summary>
                  {globalNotes.map((n) => (
                    <p key={n.id}>{n.body}</p>
                  ))}
                </details>
              )}
            </div>
          </div>
        </div>
        {live && (
          <aside ref={journal} className="stage-journal">
            <h3>
              <LuNotebookPen />
              {t('stage.log')}
            </h3>
            {scene && (
              <button type="button" className="stage-link stage-note-back" onClick={focusScene}>
                {t('stage.backScene')}
              </button>
            )}
            {log}
            {meta}
          </aside>
        )}
      </div>
      <footer className="stage-footer">
        {!blank && !!allowed && ctrl}
        {canWrite && allowed && (linked || data.receipts.some((r) => r.action === 'excerpt')) && (
          <EpisodePicker
            key={id}
            data={data}
            name={name}
            modules={allowed.stage.modules}
            disabled={disabled}
            refresh={refresh}
          />
        )}
        {canWrite && allowed && (
          <LegacyMarks
            key={id}
            data={data}
            name={name}
            modules={allowed.stage.modules}
            disabled={disabled}
            refresh={refresh}
          />
        )}
        {canWrite && (
          <ConnectionPanel
            key={JSON.stringify([id, data.actor, data.generation])}
            scenes={rows}
            chooseScene={choose}
            data={data}
            disabled={disabled}
            refresh={refresh}
          />
        )}
        {returns}
        {history && (
          <div className="stage-history">
            <LuClock3 size={16} />
            {history}
          </div>
        )}
      </footer>
      {!intro && description && <CampaignAbout description={description} />}
      {reading &&
        intro &&
        description &&
        createPortal(
          <CharacterDialog title={name} maxWidth={620} onClose={() => setReading(false)}>
            <div className="stage-read-body">
              <WikiMarkdown body={description} />
            </div>
          </CharacterDialog>,
          document.body
        )}
      {reading &&
        scene &&
        createPortal(
          <CharacterDialog
            title={t('desk.details')}
            maxWidth={540}
            onClose={() => setReading(false)}
          >
            <div className="stage-read-body">
              <strong>{label}</strong>
              {detail?.place && <p>{detail.place}</p>}
              {excerpt && <p>{excerpt}</p>}
            </div>
          </CharacterDialog>,
          document.body
        )}
      {chooser &&
        createPortal(
          <CharacterDialog title={t('stage.directory')} maxWidth={460} onClose={() => open(false)}>
            {(close) => (
              <SceneList
                rows={rows}
                pick={scene}
                choose={(row) => {
                  choose(row)
                  close()
                }}
              />
            )}
          </CharacterDialog>,
          document.body
        )}
    </div>
  )
}
