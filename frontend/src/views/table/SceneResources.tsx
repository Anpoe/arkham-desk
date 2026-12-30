import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import {
  LuPaperclip,
  LuPlus,
  LuPencilLine,
  LuEye,
  LuMap,
  LuSwords,
  LuScroll,
  LuMusic,
  LuChevronLeft,
  LuChevronRight,
} from 'react-icons/lu'
import { mediaUrl } from '../../api'
import Link from '../../components/ResourceLink'
import { type Module, type Entry } from './store'
import { type Attachment, resourceLink, keyOf, labels } from './moduleResources'
import { assetSrc } from './sceneReading'
import { resourceThumb } from './ResourcePicker'
import { useQueue, useImage } from './usePropArt'
import { types, panels, planShelf, planIndex, sceneIds, type ScenePlan } from './scenePlans'
import PropCard from './PropCard'
import type { PropView } from './tableProps'
import PropFrame from './PropFrame'
import ImageLightbox from '../../components/campaigns/ImageLightbox'
import ModuleShelf from './ModuleShelf'
import PlanEditor, { newPlan, DeploymentMap, DeletePlan } from './PlanEditor'

const icons = { panel: LuScroll, battle: LuSwords, explore: LuMap, cue: LuMusic }
type Data = ReturnType<typeof planIndex> & {
  m: Module
  readonly: boolean
  edit: (patch: Partial<Module>) => void
  open: (p: ScenePlan) => void
  preview: (p: ScenePlan) => void
  attached: Set<string>
  art: ReturnType<typeof useQueue>['status']
}
const Resources = createContext<Data | null>(null)

export function PlanProvider({
  m,
  edit,
  children,
}: {
  m: Module
  edit?: (patch: Partial<Module>) => void
  children: ReactNode
}) {
  const index = useMemo(() => planIndex(m), [m])
  const [editing, open] = useState<ScenePlan>()
  const [show, preview] = useState<ScenePlan>()
  const [view, setView] = useState<PropView>({})
  const { status: art } = useQueue(
    m.id,
    '',
    String(m.editedAt),
    m.id !== 'local' && !!m.entries.length,
    false
  )
  const attached = new Set<string>()
  for (const a of [...(m.assets ?? []), ...(m.resources ?? [])])
    if (a.entryId) attached.add(a.entryId)
  for (const r of art?.items ?? [])
    if (r.active) for (const ref of r.refs ?? []) attached.add(ref.id)
  for (const p of index.plans)
    if (p.panel || p.units?.length || p.mapVersion || p.media.some((k) => index.media.has(k)))
      for (const id of p.entries) attached.add(id)
  for (const plan of index.plans)
    for (const unit of plan.units ?? [])
      if (unit.entry && unit.token && index.media.has(unit.token)) attached.add(unit.entry)
  const image = show?.media
    .map((k) => index.media.get(k))
    .find((a) => a?.kind === 'gallery' || a?.kind === 'map')
  return (
    <Resources.Provider
      value={{
        ...index,
        m,
        readonly: !edit,
        edit: edit ?? (() => {}),
        open,
        preview,
        attached,
        art,
      }}
    >
      {children}
      {edit && editing && (
        <PlanEditor
          m={m}
          initial={editing}
          edit={edit}
          close={() => open(undefined)}
          preview={preview}
        />
      )}
      {show?.panel && (
        <PropCard
          item={{
            id: show.id,
            name: show.name,
            description: '备团预览',
            panel: { ...show.panel, scene: '预览' },
            origin: show.id,
            owner: 'pc',
            template: 'item-v1',
          }}
          generatedArt={image && assetSrc(image)}
          module={m}
          state={{
            actors: [{ id: 'pc', name: '预览', items: [], stats: {} }],
            known: [],
            goals: [],
            scene: '预览',
            time: '',
          }}
          view={view}
          onView={setView}
          blocked="备团预览，不结算行动"
          onAction={() => {}}
          onClose={() => {
            preview(undefined)
            setView({})
          }}
        />
      )}
    </Resources.Provider>
  )
}

export function useAttachedEntries() {
  return useContext(Resources)?.attached
}

export function Clip({ id }: { id: string }) {
  const data = useContext(Resources)
  return data?.attached.has(id) ? (
    <LuPaperclip className="kit-clip" role="img" aria-label="有关联附件" title="有关联附件" />
  ) : null
}
export function AddAttachment({ entry, label }: { entry: Entry; label?: string }) {
  const data = useContext(Resources)
  return data ? (
    <button
      aria-label={'添加附件 ' + entry.name}
      title="添加附件"
      onClick={() => data.open(newPlan('cue', entry.id))}
    >
      {label ? <LuPlus /> : <LuPaperclip />}
      {label}
    </button>
  ) : null
}

function ArtPreview({ src, title, failed }: { src: string; title: string; failed?: () => void }) {
  const [zoom, setZoom] = useState(false)
  return (
    <>
      <button
        type="button"
        className="entry-art-preview"
        aria-label={'放大 ' + title}
        onClick={() => setZoom(true)}
      >
        <img className="kit-art" src={src} alt={title} onError={failed} />
      </button>
      {zoom && (
        <ImageLightbox animate zIndex={1300} src={src} alt={title} onClose={() => setZoom(false)} />
      )}
    </>
  )
}

function Media({ a, zoom }: { a: Attachment; zoom?: boolean }) {
  const [failed, fail] = useState(false)
  if (a.kind === 'audio')
    return (
      <div>
        {a.title}
        <audio
          controls
          preload="none"
          src={mediaUrl('/audio/' + encodeURIComponent(a.id) + '/file')}
        />
      </div>
    )
  const src = ['map', 'gallery'].includes(a.kind)
    ? assetSrc(a)
    : a.kind === 'token'
      ? resourceThumb(a)
      : null
  if (src && !failed && zoom)
    return <ArtPreview src={src} title={a.title} failed={() => fail(true)} />
  if (src && !failed)
    return (
      <img
        loading="lazy"
        className="kit-art"
        onError={() => fail(true)}
        src={src}
        alt={a.title}
        title={a.title}
      />
    )
  return (
    <Link to={resourceLink(a)}>
      {labels[a.kind]} · {a.title}
      <LuChevronRight />
    </Link>
  )
}

export function EntryResources({
  entry,
  scattered = false,
}: {
  entry: Entry
  scattered?: boolean
}) {
  const [page, setPage] = useState(0)
  const data = useContext(Resources)
  const [value, change] = useState(0)
  const row = data?.art?.items.find((r) => r.active && r.refs?.some((ref) => ref.id === entry.id))
  const src = useImage(data?.m.id ?? '', '', row, false)
  if (!data) return null
  const { m, edit, media, plans, preview, open } = data
  const direct = plans.filter((p) => p.entries.includes(entry.id))
  const keys = new Set(
    [...(m.assets ?? []), ...(m.resources ?? [])].filter((a) => a.entryId === entry.id).map(keyOf)
  )
  direct.forEach((p) => p.media.forEach((k) => keys.add(k)))
  for (const plan of plans)
    for (const unit of plan.units ?? [])
      if (unit.entry === entry.id && unit.token) keys.add(unit.token)
  const files = [...keys].map((k) => media.get(k)).filter((a): a is Attachment => !!a)
  if (!files.length && !direct.length && !src) return null
  const planCard = (p: ScenePlan) => (
    <div key={p.id} className="kit-inline">
      <div className="row">
        {(data.readonly || planShelf(p.kind) === '地图') && !p.panel ? (
          <span className="kit-name">{p.name}</span>
        ) : (
          <button className="kit-name" onClick={() => (p.panel ? preview(p) : open(p))}>
            {p.name}
            <LuChevronRight />
          </button>
        )}
        {!data.readonly && planShelf(p.kind) !== '地图' && (
          <>
            <button aria-label={'编辑 ' + p.name} onClick={() => open(p)}>
              <LuPencilLine />
            </button>
            <DeletePlan m={m} plan={p} edit={edit} />
          </>
        )}
      </div>
      {p.panel?.kind === 'html' && p.panel.html && (
        <PropFrame
          panel={{ ...p.panel, script: undefined }}
          value={value}
          onValue={change}
          onDraft={() => {}}
          zoom={false}
        />
      )}
      {!!p.units?.length && <DeploymentMap m={m} p={p} />}
    </div>
  )
  const previews = files.filter(
    (a) =>
      !direct.some(
        (p) => p.units?.length && p.media.find((k) => media.get(k)?.kind === 'map') === keyOf(a)
      )
  )
  const artwork = src && <ArtPreview src={src} title={entry.name} />
  if (!scattered)
    return (
      <div className="kit-attached" aria-label="关联资源" role="group">
        {artwork}
        {previews.map((a) => (
          <Media key={keyOf(a)} a={a} zoom />
        ))}
        {direct.map(planCard)}
      </div>
    )

  // Keep a handout and its actions together. Each additional file has its own place.
  const pieces: { id: string; content: ReactNode }[] = []
  if (artwork) pieces.push({ id: 'art', content: artwork })
  const captions = new Map<string, ScenePlan[]>()
  for (const p of direct) {
    const cover = p.media.find((k) => previews.some((a) => keyOf(a) === k))
    if (!cover || p.units?.length || p.panel) {
      pieces.push({ id: 'plan:' + p.id, content: planCard(p) })
    } else {
      captions.set(cover, [...(captions.get(cover) ?? []), p])
    }
  }
  for (const a of previews) {
    const id = keyOf(a)
    pieces.push({
      id,
      content: (
        <>
          <Media a={a} zoom />
          {captions.get(id)?.map(planCard)}
        </>
      ),
    })
  }
  const pages = Math.ceil(pieces.length / 4)
  const current = Math.max(0, Math.min(page, pages - 1))
  const visible = pieces.slice(current * 4, current * 4 + 4)
  return (
    <div
      className="kit-attached entry-scatter"
      role="group"
      aria-label="关联资源"
      data-count={visible.length}
    >
      {visible.map((piece) => (
        <div className="entry-piece" key={piece.id}>
          {piece.content}
        </div>
      ))}
      {pages > 1 && (
        <div className="entry-pages">
          <button
            type="button"
            aria-label="上一组素材"
            onClick={() => setPage((current + pages - 1) % pages)}
          >
            <LuChevronLeft />
          </button>
          <span aria-live="polite">
            {current + 1} / {pages}
          </span>
          <button
            type="button"
            aria-label="下一组素材"
            onClick={() => setPage((current + 1) % pages)}
          >
            <LuChevronRight />
          </button>
        </div>
      )}
    </div>
  )
}

export function SceneResources({
  actions,
  shelf,
  target,
  locate: navigate,
  setScene,
  scene,
  inspect,
  choose,
}: {
  actions?: { choose: () => void; archive: () => void; canArchive: boolean }
  shelf: '地图' | '素材'
  target: string
  locate: (p: ScenePlan) => void
  setScene: (s: string) => void
  scene: string
  inspect: (e: Entry) => void
  choose: () => void
}) {
  const { m, edit, entries, media, plans, links, open, preview, issues } = useContext(Resources)!
  const filter = scene
  const scoped = plans.filter((p) => planShelf(p.kind) === shelf)
  const kinds = (Object.keys(types) as ScenePlan['kind'][]).filter((k) => planShelf(k) === shelf)
  const [query, search] = useState('')
  const [kind, group] = useState('')
  const [focusedId, setFocus] = useState(target)
  const focus = scoped.some((p) => p.id === focusedId) ? focusedId : ''
  const active = entries.get(filter)
  const ids = active ? sceneIds(m, active) : null
  const scenes = m.entries.filter((e) => e.kind === '场景')
  const files = [...media.values()].filter((a) => (a.kind === 'map') === (shelf === '地图'))
  const fileTypes = [...new Set(files.map((a) => a.kind))]
  const refs = new Map<string, Set<string>>()
  const bind = (key: string, id: string) => {
    if (!refs.has(key)) refs.set(key, new Set())
    refs.get(key)!.add(id)
  }
  for (const a of files) if (a.entryId) bind(keyOf(a), a.entryId)
  for (const p of plans) {
    for (const key of p.media) for (const id of p.entries) bind(key, id)
    for (const u of p.units ?? []) {
      if (!u.token) continue
      if (u.entry) bind(u.token, u.entry)
      for (const id of p.entries) bind(u.token, id)
    }
  }
  const text = query.trim().toLowerCase()
  const fileKeys = new Set(
    files
      .filter((a) => {
        if (focus || (kind && kind !== 'file:' + a.kind)) return false
        const attached = [...(refs.get(keyOf(a)) ?? [])]
        return (
          (!ids || attached.some((id) => ids.has(id))) &&
          [a.title, a.originTitle, a.category, ...attached.map((id) => entries.get(id)?.name)]
            .join(' ')
            .toLowerCase()
            .includes(text)
        )
      })
      .map(keyOf)
  )
  const rows = scoped.filter(
    (p) =>
      (!focus || p.id === focus) &&
      (!ids || p.entries.some((id) => ids.has(id))) &&
      (!kind || (kind === 'check' ? issues(p).length : p.kind === kind)) &&
      [
        p.name,
        p.trigger,
        ...p.entries.map((k) => entries.get(k)?.name),
        ...p.media.map((k) => media.get(k)?.title),
      ]
        .join(' ')
        .toLowerCase()
        .includes(text)
  )
  function locate(id: string) {
    setFocus(id)
    setScene('')
    group('')
    search('')
  }
  const count = rows.length + fileKeys.size
  const toolbar = (
    <>
      <div className="row library-filter">
        <select
          aria-label="按场景查看"
          value={filter}
          onChange={(ev) => {
            setScene(ev.target.value)
            setFocus('')
          }}
        >
          <option value="">全部场景</option>
          {scenes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label="资源类型"
          value={kind}
          onChange={(ev) => {
            group(ev.target.value)
            setFocus('')
          }}
        >
          <option value="">全部类型</option>
          {kinds.map((k) => (
            <option value={k} key={k}>
              {types[k]}
            </option>
          ))}
          {fileTypes.map((k) => (
            <option key={k} value={'file:' + k}>
              {k === 'map' ? '地图原图' : k === 'gallery' ? '图片' : labels[k]}
            </option>
          ))}
          <option value="check">待核对 · {scoped.filter((p) => issues(p).length).length}</option>
        </select>
        <input
          type="search"
          aria-label={shelf + '方案搜索'}
          placeholder="搜索名称、条目或素材"
          value={query}
          onChange={(ev) => {
            search(ev.target.value)
            setFocus('')
          }}
        />
      </div>
      <small aria-live="polite">{count} 项</small>
      <div className="scene-stage-actions">
        {shelf !== '地图' &&
          kinds.map((k) => (
            <button key={k} onClick={() => open(newPlan(k, active?.id))}>
              <LuPlus />
              {types[k]}
            </button>
          ))}
        {focus && <button onClick={() => locate('')}>显示全部</button>}
      </div>
      <button onClick={choose} title="模组资源" aria-label="模组资源">
        <LuPaperclip />
      </button>
    </>
  )
  return (
    <ModuleShelf
      inline
      initial={shelf}
      m={m}
      edit={edit}
      choose={actions?.choose ?? choose}
      archive={actions?.archive ?? choose}
      canArchive={!!actions?.canArchive}
      toolbar={toolbar}
      mapScene={active?.id}
      fileKeys={fileKeys}
    >
      {!count && (
        <div className="scene-empty">
          {filter || query || kind || focus ? '没有匹配的资源' : '暂无' + shelf}
        </div>
      )}
      {rows.map((p) => {
        const Icon = icons[p.kind]
        const files = p.media.map((k) => media.get(k)).filter((a): a is Attachment => !!a)
        return (
          <div key={p.id} className="scene-event-card">
            <div className="library-preview">
              {p.units?.length ? (
                <DeploymentMap m={m} p={p} />
              ) : files[0] ? (
                <Media a={files[0]} />
              ) : p.panel ? (
                <div className="scene-readaloud">{p.panel.text}</div>
              ) : (
                <Icon />
              )}
            </div>
            <div className="scene-event-top">
              {shelf === '地图' ? (
                <span className="kit-name" title={p.name}>
                  {p.name}
                </span>
              ) : (
                <button
                  className="kit-name"
                  title={p.name}
                  onClick={() => (p.panel ? preview(p) : open(p))}
                >
                  {p.name}
                </button>
              )}
              {shelf !== '地图' && (
                <div className="row">
                  {p.panel && (
                    <button aria-label={'预览 ' + p.name} onClick={() => preview(p)}>
                      <LuEye />
                    </button>
                  )}
                  <button aria-label={'编辑 ' + p.name} onClick={() => open(p)}>
                    <LuPencilLine />
                  </button>
                  <DeletePlan m={m} plan={p} edit={edit} />
                </div>
              )}
            </div>
            <small>
              <Icon /> {p.panel ? panels[p.panel.kind] : types[p.kind]}
            </small>
            {p.trigger && (
              <span>
                {p.ready ? '主持可用 · ' : ''}
                {p.trigger}
              </span>
            )}
            {issues(p).length > 0 && <small className="kit-warn">{issues(p).join(' · ')}</small>}
            <div className="row">
              {p.entries.map((id) => {
                const e = entries.get(id)
                return (
                  e && (
                    <button key={id} className="scene-chip" onClick={() => inspect(e)}>
                      {e.name}
                    </button>
                  )
                )
              })}
              {links(p).map((q) => (
                <button
                  key={q.id}
                  onClick={() => {
                    locate(q.id)
                    if (planShelf(q.kind) !== shelf) navigate(q)
                  }}
                >
                  <LuChevronRight />
                  {q.name}
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </ModuleShelf>
  )
}
