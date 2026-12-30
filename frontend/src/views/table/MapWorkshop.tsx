import { createPortal } from 'react-dom'
import { SceneSurface } from './SceneSurface'
import BattleSetup from './BattleSetup'
import SegmentControl from '../../components/campaigns/SegmentControl'
import { useEffect, useRef, useState } from 'react'
import {
  LuUndo2,
  LuRedo2,
  LuSave,
  LuUpload,
  LuMap,
  LuSwords,
  LuLightbulb,
  LuChevronRight,
} from 'react-icons/lu'
import api from '../../api/client'
import { mediaUrl } from '../../api'
import { snapToGrid, snapToHalf } from '../../components/maps/vtt/geometry'
import VttEditorView, { type MapLayer } from '../../components/maps/vtt/VttEditorView'
import { useDocumentHistory } from '../../components/maps/vtt/useVttDocument'
import type { Module } from './store'
import { combine } from './moduleResources'
import { AtlasCanvas, type Area, type Edge, type Point } from './AtlasCanvas'

type Room = Area & {
  entry?: string
  event?: string
  reward?: string
  damage?: number
  skill?: string
  clue?: string
  source?: string
  required?: boolean
  private?: boolean
  dark?: boolean
  inferred?: boolean
}
type Passage = Edge & {
  skill?: string
  secret?: boolean
  uncertain?: boolean
  oneWay?: boolean
  key?: string
  source?: string
  cost?: number | null
}
type Plan = {
  rooms: Room[]
  links: Passage[]
  start: string
  grid: string
  scale?: number | null
  unit: string
  notes: string[]
  sourceId: string
  pixels: number
  offset: Point
  portals?: [Point, Point, boolean][]
  walls: [Point, Point][]
  lights: [Point, number][]
}
type Result = { version: string | null; plan?: Plan; issues?: string[]; reused?: boolean }
const identity = (p: Plan | null) => p
const endpoint = '/table/exploration'
const request = (m: Module, action: string, signal: AbortSignal, options: object = {}) =>
  api.post(
    endpoint,
    {
      module: m.id,
      action,
      version: m.mapVersion || '',
      ...(action === 'load'
        ? {}
        : {
            draft: {
              id: m.id,
              assets: m.assets,
              resources: m.resources,
              source: m.source,
              entries: m.entries,
              documents: m.documents,
              system: m.system,
            },
          }),
      ...options,
    },
    { signal }
  ) as Promise<Result>
function pin(m: Module, version: string) {
  return {
    mapVersion: version,
    mapVersions: Array.from(
      new Set([...(m.mapVersions ?? []), ...(m.mapVersion ? [m.mapVersion] : []), version])
    ),
  }
}
export async function prepareMaps(m: Module, signal: AbortSignal, vision = false) {
  const source = combine([...(m.resources ?? []), ...(m.assets ?? [])]).find(
    (a) => a.kind === 'map'
  )
  if (
    !source &&
    m.entries.filter((e) => ['地点', '区域', '房间'].includes(e.kind)).length < 2 &&
    ![m.source, ...(m.documents ?? []).map((d) => d.text), ...m.entries.map((e) => e.text)].some(
      (text) => /探索|地下室|楼梯|大厅|书房|地牢|战斗区域|暗门|通往/.test(text || '')
    )
  )
    return {}
  const result = await request(m, vision && source ? 'vision' : 'prepare', signal, {
    background: true,
  })
  signal.throwIfAborted()
  return result.version ? pin(m, result.version) : {}
}

export function Workshop({
  m,
  edit,
  initial,
  scene,
  changed,
}: {
  changed?: (dirty: boolean) => void
  m: Module
  edit: (v: Partial<Module>) => void
  initial?: string
  scene?: string
}) {
  const maps = combine([...(m.resources ?? []), ...(m.assets ?? [])]).filter(
    (a) => a.kind === 'map'
  )
  const [source, setSource] = useState(initial ?? maps[0]?.id ?? '')
  const [tab, setTab] = useState<string>(
    maps.length || m.scenePlans?.some((p) => ['battle', 'explore'].includes(p.kind))
      ? 'battle'
      : 'explore'
  )
  const [deploymentDirty, setDeploymentDirty] = useState(false)
  const [targetNode, setTargetNode] = useState<HTMLDivElement | null>(null)
  const [observer, lookFrom] = useState<{ x: number; y: number }>()
  const [geometry, showGeometry] = useState(true)
  const [unsupported, markUnsupported] = useState(false)
  const [layerDirty, setLayerDirty] = useState(false)
  function leaveDeployment() {
    if (deploymentDirty && !confirm('未保存的部署修改将丢失，仍要切换吗？')) return false
    setDeploymentDirty(false)
    return true
  }
  const history = useDocumentHistory(null as Plan | null, identity)
  const { doc: plan, reset, update, dirty, undo, redo, depths } = history
  const [selected, select] = useState('')
  const [version, setVersion] = useState(m.mapVersion || '')
  const [link, chooseLink] = useState('')
  const [target, setTarget] = useState('')
  const [mode, setMode] = useState('')
  const [snap, setSnap] = useState('grid')
  const [draft, setDraft] = useState<Point[]>([])
  const [error, fail] = useState('')
  const [progress, status] = useState('')
  const [reference, compare] = useState<Plan>()
  const [preview, show] = useState(false)
  useEffect(
    () => changed?.(dirty || draft.length > 0 || deploymentDirty || layerDirty),
    [dirty, changed, draft.length, deploymentDirty, layerDirty]
  )
  const [prompt, setPrompt] = useState('')

  const [vtt, setVtt] = useState<string>()
  const [background, setBackground] = useState<{
    url: string
    x: number
    y: number
    w: number
    h: number
  }>()
  useEffect(
    () => () => {
      if (background?.url.startsWith('blob:')) URL.revokeObjectURL(background.url)
    },
    [background]
  )
  const saveButton = useRef<HTMLButtonElement>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const room = plan?.rooms.find((r) => r.id === selected) ?? plan?.rooms[0]
  const patch = (change: Partial<Plan>) => update((p) => (p ? { ...p, ...change } : null))
  const changeRoom = (change: Partial<Room>) =>
    patch({ rooms: plan?.rooms.map((r) => (r.id === room?.id ? { ...r, ...change } : r)) })
  const adjacent = plan?.links.filter((d) => d.a === room?.id || d.b === room?.id) ?? []
  const door = adjacent.find((d) => d.id === link) ?? adjacent[0]
  const changeDoor = (change: Partial<Passage>) =>
    patch({ links: plan?.links.map((d) => (d.id === door?.id ? { ...d, ...change } : d)) })
  const choose = (id: string) => {
    select(id)
    setDraft([])
    setMode('')
    chooseLink('')
    setTarget('')
  }
  async function run(action: string, ref = version) {
    if (
      action !== 'save' &&
      action !== 'paint' &&
      dirty &&
      !confirm('未保存的地图修改将丢失，继续吗？')
    )
      return
    if (
      action === 'vision' &&
      !confirm('将当前地图图片发送到视觉模型，可能计费。可在处理时取消等待。')
    )
      return
    if (
      action === 'paint' &&
      !confirm('仅将风格文字发送到绘图服务，可能计费。取消会保留原图，服务商仍可能收费。')
    )
      return
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const signal = controller.signal
    status(action === 'paint' ? '绘制材质…' : action === 'save' ? '保存中…' : '核对地图…')
    fail('')
    try {
      if (action === 'paint') {
        const result = (await api.post(
          endpoint + '/paint',
          { approved: true, prompt },
          { signal }
        )) as { texture: string[]; tile: string }
        signal.throwIfAborted()
        changeRoom({ texture: result.texture, tile: result.tile })
        return
      }
      const res = await request(m, action, signal, {
        version: ref,
        source,
        ...(action === 'save' ? { plan } : {}),
      })
      signal.throwIfAborted()
      if (!res.plan || !res.version) {
        fail('未找到探索地点，可新建简图。')
        return
      }
      if (action === 'load' && plan) compare(plan)
      else compare(res.plan)
      setVersion(res.version)
      reset(res.plan)
      choose(action === 'save' && room ? room.id : res.plan.start)
      if (action === 'save') {
        edit(pin(m, res.version))
        requestAnimationFrame(() => saveButton.current?.focus())
      }
      fail(res.issues?.join(' · ') ?? '')
      if (action !== 'save') setBackground(undefined)
      if (res.plan.sourceId) {
        const p = res.plan
        const meta = (await api.get(
          '/maps/' + encodeURIComponent(p.sourceId) + '/vtt/authoring'
        )) as { image_url: string; pixel_width: number; pixel_height: number }
        signal.throwIfAborted()
        if (meta.pixel_width && meta.pixel_height)
          setBackground({
            url: mediaUrl(meta.image_url),
            x: -p.offset[0] / p.pixels,
            y: -p.offset[1] / p.pixels,
            w: meta.pixel_width / p.pixels,
            h: meta.pixel_height / p.pixels,
          })
      }
    } catch (e) {
      if (!signal.aborted)
        fail(
          e instanceof TypeError
            ? '无法连接地图服务。请稍后重试，未保存的编辑仍在当前窗口。'
            : String(e)
        )
    } finally {
      if (abort.current === controller) status('')
    }
  }
  function apply(layer: MapLayer) {
    const { doc, offset, cellPx } = layer
    const point = (p: { x: number; y: number }): Point => [p.x, p.y]
    const walls = [...doc.line_of_sight, ...doc.objects_line_of_sight].flatMap((line) =>
      line.slice(1).map((p, i): [Point, Point] => [point(line[i]), point(p)])
    )
    const next: Plan = {
      ...(plan ?? {
        start: 'entry',
        rooms: [
          {
            id: 'entry',
            name: '入口',
            floor: 1,
            points: [
              [0, 0],
              [4, 0],
              [4, 4],
              [0, 4],
            ],
            inferred: true,
          },
        ],
        links: [],
        unit: 'm',
      }),
      sourceId: layer.id || '',
      pixels: cellPx,
      offset: point(offset),
      walls,
      portals: doc.portals
        .filter((d) => d.bounds.length === 2)
        .map((d) => [point(d.bounds[0]), point(d.bounds[1]), !!d.closed]),
      grid: 'square',
      lights: doc.lights.filter((l) => l.intensity > 0).map((l) => [point(l.position), l.range]),
      notes: [
        ...(plan?.notes ?? []),
        ...doc.portals.map((d) => '门窗待核对 ' + d.bounds.map(point).join(' / ')),
      ],
    }
    update(() => next)
    if (vtt !== undefined) setLayerDirty(false)
    setTab('explore')
    setBackground({
      url: layer.imageUrl,
      x: -offset.x / cellPx,
      y: -offset.y / cellPx,
      w: layer.pixelWidth / cellPx,
      h: layer.pixelHeight / cellPx,
    })
    setVtt(undefined)
  }
  function finish(points: Point[]) {
    if (!room || !plan) return
    if (mode === '重绘') changeRoom({ points, inferred: false })
    else {
      const id = crypto.randomUUID()
      patch({
        rooms: [
          ...plan.rooms,
          { id, name: '区域 ' + (plan.rooms.length + 1), floor: room.floor, points },
        ],
      })
      choose(id)
    }
    setDraft([])
    setMode('')
  }
  function draw(p: Point) {
    const f = snap === 'grid' ? snapToGrid : snapToHalf
    const { x, y } = snap === 'free' ? { x: p[0], y: p[1] } : f({ x: p[0], y: p[1] })
    if (mode === '矩形' && draft.length) {
      const [a, b] = draft[0]
      if (a !== x && b !== y)
        finish([
          [a, b],
          [x, b],
          [x, y],
          [a, y],
        ])
    } else if (mode === '家具') {
      changeRoom({
        furniture: [...(room?.furniture ?? []), { name: '木桌', at: [x, y], locked: false }],
      })
      setMode('')
    } else if (mode === '门位') {
      changeDoor({ via: [x, y] })
      setMode('')
    } else setDraft([...draft, [x, y]])
  }
  const versions = Array.from(
    new Set([...(m.mapVersions ?? []), m.mapVersion, version].filter(Boolean))
  ) as string[]
  const shared = !!source && !source.startsWith('draft-') && !unsupported
  const aligned = !!(shared && plan?.sourceId === source && background && room?.floor === 1)
  const visible = shared && (tab !== 'explore' || !plan || aligned)
  const exploration = room && plan && (
    <AtlasCanvas
      overlay={aligned}
      key={version + room.floor}
      map={{ ...plan, current: room.id, focus: room.id, tokens: [] }}
      select={choose}
      draw={mode ? draw : undefined}
      draft={draft}
      background={room.floor === 1 ? background : undefined}
      portals={room.floor === 1 ? plan.portals : []}
      walls={room.floor === 1 ? plan.walls : []}
      lights={room.floor === 1 ? plan.lights : []}
    />
  )
  const tabs = (
    <SegmentControl
      label="地图用途"
      value={vtt !== undefined ? 'vtt' : tab}
      options={[
        {
          key: 'battle',
          label: (
            <>
              <LuSwords />
              棋子部署
            </>
          ),
        },
        {
          key: 'explore',
          label: (
            <>
              <LuMap />
              探索区域
            </>
          ),
        },
        {
          key: 'vtt',
          label: (
            <>
              <LuLightbulb />
              墙体与光照
            </>
          ),
        },
      ]}
      onChange={(next) => {
        if (next === (vtt !== undefined ? 'vtt' : tab)) return
        if (
          vtt !== undefined &&
          layerDirty &&
          !confirm('未保存的墙体与光照修改将丢失，仍要切换吗？')
        )
          return
        if (vtt !== undefined) setLayerDirty(false)
        if (next === 'vtt' && !shared) {
          if (!leaveDeployment()) return
          setVtt(source.startsWith('draft-') ? '' : source)
          return
        }
        setVtt(undefined)
        setTab(next)
        if (next === 'explore' && !plan && version) void run('load')
      }}
    />
  )
  if (vtt !== undefined)
    return (
      <div className="map-layers">
        {tabs}
        <div className="fade-in" style={{ height: 'min(70dvh, 88dvh - 135px)' }}>
          <VttEditorView
            embedded={{
              id: vtt || undefined,
              changed: setLayerDirty,
              close: () => {
                setLayerDirty(false)
                setVtt(undefined)
              },
              apply,
            }}
          />
        </div>
      </div>
    )
  return (
    <div
      className="atlas-edit"
      onKeyDown={(e) => {
        if (
          tab === 'explore' &&
          (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === 'z' &&
          !['INPUT', 'SELECT'].includes((e.target as HTMLElement).tagName)
        ) {
          e.preventDefault()
          if (e.shiftKey) redo()
          else undo()
        }
      }}
    >
      {progress && (
        <div className="atlas-bar" role="status">
          {progress}
          <button
            onClick={() => {
              abort.current?.abort()
              status('')
            }}
          >
            取消
          </button>
        </div>
      )}
      {error && <div role="alert">{error}</div>}
      <fieldset style={{ padding: 0, border: 0, minWidth: 0, margin: 0 }} disabled={!!progress}>
        <div className="workshop-switch">
          {tabs}
          <div className="map-drafts" role="status">
            {tab !== 'battle' && deploymentDirty && <span>部署未保存</span>}
            {tab !== 'explore' && (dirty || draft.length > 0) && <span>探索未保存</span>}
            {tab !== 'vtt' && layerDirty && <span>墙光未保存</span>}
          </div>
          <div className="atlas-bar map-source">
            {maps.length > 0 && (
              <select
                aria-label="地图原件"
                value={source}
                onChange={(e) => {
                  if ((dirty || draft.length) && !confirm('切换地图会丢弃当前探索草稿，继续吗？'))
                    return
                  if (layerDirty && !confirm('切换底图会丢弃未保存的墙光，继续吗？')) return
                  if (!leaveDeployment()) return
                  setLayerDirty(false)
                  lookFrom(undefined)
                  markUnsupported(false)
                  if (tab === 'vtt' && (!e.target.value || e.target.value.startsWith('draft-')))
                    setTab('battle')
                  setSource(e.target.value)
                  reset(null)
                  setBackground(undefined)
                  compare(undefined)
                  choose('')
                  fail('')
                  setVersion(m.mapVersion ?? '')
                }}
              >
                <option value="">示意网格</option>
                {maps.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            )}
            {source && !source.startsWith('draft-') && (
              <button
                aria-label="导入 VTT"
                title="导入 VTT 文件"
                onClick={() => {
                  if (layerDirty && !confirm('导入文件会丢弃未保存的墙光，继续吗？')) return
                  if (leaveDeployment()) {
                    setLayerDirty(false)
                    setVtt('')
                  }
                }}
              >
                <LuUpload />
              </button>
            )}
          </div>
        </div>
        {tab === 'explore' && (
          <div className="atlas-bar exploration-actions">
            {!plan && (
              <>
                {' '}
                <button
                  title={
                    source ? '从该图的 VTT 墙线提取区域' : '根据模组文本推定区域，保存前需核对'
                  }
                  onClick={() => void run('prepare')}
                >
                  {source ? '从墙线提取区域' : '从文字推断区域'}
                </button>
                {source && <button onClick={() => void run('vision')}>视觉识别</button>}
                <button onClick={() => void run('blank')}>新建空白图</button>
              </>
            )}
            {dirty && <span role="status">未保存</span>}
            {versions.length > 0 && (
              <>
                <select
                  aria-label="地图版本"
                  value={version}
                  onChange={(e) => void run('load', e.target.value)}
                >
                  {versions.map((v, i) => (
                    <option key={v} value={v}>
                      {v === version && !m.mapVersions?.includes(v) && v !== m.mapVersion
                        ? '临时草稿'
                        : '版本 ' + (i + 1)}
                      {v === m.mapVersion ? ' · 当前' : ''}
                    </option>
                  ))}
                </select>
                <button onClick={() => void run('load')}>载入</button>
                {reference && plan && reference !== plan && (
                  <button aria-pressed={preview} onClick={() => show(!preview)}>
                    对比
                  </button>
                )}
              </>
            )}
            {plan && (
              <button
                ref={saveButton}
                style={{ color: 'var(--gold)' }}
                onClick={() => void run('save')}
              >
                <LuSave />
                保存并用于新团
              </button>
            )}
          </div>
        )}
        <div className="map-workbench" data-shared={visible} data-mode={tab}>
          {shared && (
            <div className="map-layers" data-passive={tab !== 'vtt'} hidden={!visible}>
              <VttEditorView
                key={source}
                embedded={{
                  id: source,
                  apply,
                  changed: setLayerDirty,
                  close: () => setTab('battle'),
                  board: {
                    observer,
                    active: tab === 'vtt',
                    stage: setTargetNode,
                    geometry: geometry && tab === 'battle',
                    unavailable: () => {
                      markUnsupported(true)
                      setTab((t) => (t === 'vtt' ? 'battle' : t))
                    },
                  },
                }}
              />
            </div>
          )}
          {(tab === 'battle' || deploymentDirty || shared) && (
            <div hidden={tab !== 'battle'} className="deployment-controls">
              <SceneSurface.Provider
                value={
                  shared
                    ? {
                        target: targetNode,
                        source,
                        active: tab === 'battle',
                        viewFrom: (point) => {
                          lookFrom(point)
                          setTab('vtt')
                        },
                        geometry,
                        showGeometry,
                      }
                    : null
                }
              >
                <BattleSetup
                  changed={setDeploymentDirty}
                  scene={scene}
                  key={source}
                  m={m}
                  edit={edit}
                  source={source}
                />
              </SceneSurface.Provider>
            </div>
          )}
          {tab === 'explore' && !plan && shared && (
            <div className="atlas-bar">
              <button onClick={() => setTab('vtt')}>从墙光图层创建区域</button>
            </div>
          )}
          {tab === 'explore' && plan && room && (
            <div className="explore-controls fade-in">
              <div className="atlas-bar">
                <button disabled={!depths.undo} onClick={undo} aria-label="撤销">
                  <LuUndo2 />
                </button>
                <button disabled={!depths.redo} onClick={redo} aria-label="重做">
                  <LuRedo2 />
                </button>

                {plan.sourceId && plan.sourceId !== source && (
                  <button
                    onClick={() => {
                      if (layerDirty && !confirm('切换底图会丢弃未保存的墙光，继续吗？')) return
                      if (leaveDeployment()) {
                        setLayerDirty(false)
                        setVtt(plan.sourceId)
                      }
                    }}
                  >
                    关联 VTT
                  </button>
                )}
              </div>
              {preview && reference && (
                <div className="fade-in">
                  <span>对照版本</span>
                  <AtlasCanvas
                    map={{ ...reference, current: reference.start, focus: room.id, tokens: [] }}
                    select={() => {}}
                    walls={reference.walls}
                    lights={reference.lights}
                  />
                  <span>编辑中</span>
                </div>
              )}
              {aligned ? targetNode && createPortal(exploration, targetNode) : exploration}
              <div className="atlas-bar">
                {['矩形', '多边形', '重绘', '家具'].map((v) => (
                  <button
                    key={v}
                    aria-pressed={mode === v}
                    title={v === '重绘' ? '重绘所选区域轮廓' : '点击图上位置'}
                    onClick={() => {
                      setDraft([])
                      setMode(v === mode ? '' : v)
                    }}
                  >
                    {v}
                  </button>
                ))}
                <select aria-label="吸附" value={snap} onChange={(e) => setSnap(e.target.value)}>
                  <option value="grid">整格</option>
                  <option value="half">半格</option>
                  <option value="free">自由</option>
                </select>
                {mode && (
                  <>
                    <button
                      onClick={() => {
                        setMode('')
                        setDraft([])
                      }}
                    >
                      取消绘制
                    </button>
                    {draft.length >= 3 && <button onClick={() => finish(draft)}>闭合</button>}
                  </>
                )}
              </div>
              {mode && (
                <span role="status">
                  {mode === '矩形'
                    ? '点选两个对角确定区域'
                    : mode === '家具'
                      ? '点选家具位置'
                      : '依次点选顶点，至少三个点后闭合'}
                </span>
              )}
              {room.inferred && (
                <span className="scene-chip" title={room.source}>
                  推定区域 · 待核对
                </span>
              )}
              <div className="atlas-fields">
                <label>
                  区域
                  <select value={room.id} onChange={(e) => choose(e.target.value)}>
                    {plan.rooms.map((r, i) => (
                      <option key={r.id} value={r.id}>
                        {i + 1} · {r.floor} 层 · {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  名称
                  <input
                    maxLength={100}
                    value={room.name}
                    onChange={(e) => changeRoom({ name: e.target.value })}
                  />
                </label>
                <label>
                  楼层
                  <input
                    type="number"
                    value={room.floor}
                    onChange={(e) => changeRoom({ floor: Number(e.target.value) })}
                  />
                </label>
                <label>
                  关联
                  <select
                    value={room.entry || ''}
                    onChange={(e) => changeRoom({ entry: e.target.value })}
                  >
                    <option value="">未关联</option>
                    {m.entries.map((e) => (
                      <option value={e.id} key={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="atlas-bar">
                <button
                  aria-pressed={plan.start === room.id}
                  onClick={() => patch({ start: room.id })}
                >
                  入口
                </button>
                {(['required', 'dark', 'private', 'inferred'] as const).map((k, i) => (
                  <label key={k}>
                    <input
                      type="checkbox"
                      checked={!!room[k]}
                      onChange={(e) => changeRoom({ [k]: e.target.checked })}
                    />
                    {['必经', '暗处', '隐藏名称', '推定'][i]}
                  </label>
                ))}
                <button
                  disabled={room.id === plan.start}
                  onClick={() => {
                    patch({
                      rooms: plan.rooms.filter((r) => r !== room),
                      links: plan.links.filter((d) => !adjacent.includes(d)),
                    })
                    choose(plan.start)
                  }}
                >
                  移除区域及连接
                </button>
              </div>
              <details className="map-fold">
                <summary>
                  <LuChevronRight />
                  新建与识别
                </summary>
                <div className="atlas-bar">
                  {' '}
                  <button
                    title={
                      source ? '从该图的 VTT 墙线提取区域' : '根据模组文本推定区域，保存前需核对'
                    }
                    onClick={() => void run('prepare')}
                  >
                    {source ? '从墙线提取区域' : '从文字推断区域'}
                  </button>
                  {source && <button onClick={() => void run('vision')}>视觉识别</button>}
                  <button onClick={() => void run('blank')}>新建空白图</button>
                </div>
              </details>
              <details className="map-fold">
                <summary>
                  <LuChevronRight />
                  网格与比例
                </summary>
                <div className="atlas-bar">
                  {' '}
                  <select
                    aria-label="网格"
                    value={plan.grid}
                    onChange={(e) => patch({ grid: e.target.value })}
                  >
                    <option value="free">无网格</option>
                    <option value="square">方格</option>
                    <option value="hex">六边形</option>
                  </select>
                  <label>
                    每格
                    <input
                      type="number"
                      min="0.01"
                      placeholder="未知"
                      value={plan.scale ?? ''}
                      onChange={(e) => patch({ scale: Number(e.target.value) || null })}
                    />
                  </label>
                  <select
                    aria-label="比例单位"
                    value={plan.unit}
                    onChange={(e) => patch({ unit: e.target.value })}
                  >
                    <option value="m">米</option>
                    <option value="ft">英尺</option>
                  </select>
                </div>
              </details>
              <details className="map-fold">
                <summary>
                  <LuChevronRight />
                  机关、检定与奖励
                </summary>
                <div className="atlas-fields">
                  <label>
                    事件
                    <input
                      value={room.event ?? ''}
                      placeholder="机关或触发条件"
                      onChange={(e) => changeRoom({ event: e.target.value })}
                    />
                  </label>
                  <label>
                    检定
                    <input
                      value={room.skill ?? ''}
                      placeholder="技能或属性"
                      onChange={(e) => changeRoom({ skill: e.target.value })}
                    />
                  </label>
                  <label>
                    一次奖励
                    <input
                      value={room.reward ?? ''}
                      onChange={(e) => changeRoom({ reward: e.target.value })}
                    />
                  </label>
                  <label>
                    扣除 HP
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={room.damage ?? 0}
                      onChange={(e) => changeRoom({ damage: +e.target.value })}
                    />
                  </label>
                  <label>
                    线索卡
                    <input
                      value={room.clue ?? ''}
                      placeholder="触发后公开"
                      onChange={(e) => changeRoom({ clue: e.target.value })}
                    />
                  </label>
                </div>
              </details>
              <details className="map-fold">
                <summary>
                  <LuChevronRight />
                  通道与门窗 · {adjacent.length}
                </summary>
                <div className="atlas-bar">
                  <select
                    aria-label="连接目标"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    <option value="">选择目标区域</option>
                    {plan.rooms.map(
                      (r, i) =>
                        r !== room && (
                          <option key={r.id} value={r.id}>
                            {i + 1} · {r.floor} 层 · {r.name}
                          </option>
                        )
                    )}
                  </select>
                  <button
                    disabled={!target}
                    onClick={() => {
                      const id = crypto.randomUUID()
                      patch({
                        links: [
                          ...plan.links,
                          {
                            a: room.id,
                            b: target,
                            id,
                            kind:
                              plan.rooms.find((r) => r.id === target)?.floor === room.floor
                                ? 'door'
                                : 'stairs',
                          },
                        ],
                      })
                      chooseLink(id)
                    }}
                  >
                    连接
                  </button>
                </div>
                {door && (
                  <div className="atlas-bar">
                    <select
                      aria-label="连接"
                      value={door.id}
                      onChange={(e) => chooseLink(e.target.value)}
                    >
                      {adjacent.map((d, i) => (
                        <option key={d.id} value={d.id}>
                          {i + 1} · {d.a === room.id ? '→' : '←'}{' '}
                          {plan.rooms.find((r) => r.id === (d.a === room.id ? d.b : d.a))?.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="类型"
                      value={door.kind}
                      onChange={(e) => changeDoor({ kind: e.target.value })}
                    >
                      {Object.entries({
                        path: '通道',
                        door: '门',
                        window: '窗',
                        stairs: '楼梯',
                        wall: '墙',
                      }).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    {(['locked', 'opened', 'secret', 'oneWay', 'uncertain'] as const).map(
                      (k, i) => (
                        <label key={k}>
                          <input
                            type="checkbox"
                            checked={!!door[k]}
                            onChange={(e) => changeDoor({ [k]: e.target.checked })}
                          />
                          {['上锁', '开启', '暗门', '单向', '待核对'][i]}
                        </label>
                      )
                    )}
                    <label>
                      检定
                      <input
                        value={door.skill ?? ''}
                        placeholder="技能或属性"
                        onChange={(e) => changeDoor({ skill: e.target.value })}
                      />
                    </label>
                    <label>
                      钥匙
                      <input
                        value={door.key ?? ''}
                        onChange={(e) => changeDoor({ key: e.target.value })}
                      />
                    </label>
                    <label>
                      路程
                      <input
                        type="number"
                        value={door.cost ?? ''}
                        onChange={(e) => changeDoor({ cost: Number(e.target.value) || null })}
                      />
                    </label>
                    <button onClick={() => setMode('门位')}>定位门窗</button>
                    <button onClick={() => patch({ links: plan.links.filter((d) => d !== door) })}>
                      断开
                    </button>
                  </div>
                )}
              </details>
              <details className="map-fold">
                <summary>
                  <LuChevronRight />
                  家具与地面
                </summary>
                {room.furniture?.map((f, i) => {
                  const updateItem = (v: Partial<typeof f>) =>
                    changeRoom({
                      furniture: room.furniture?.map((o) => (o === f ? { ...f, ...v } : o)),
                    })
                  return (
                    <div className="atlas-bar" key={i}>
                      <input
                        aria-label="家具"
                        disabled={f.locked}
                        value={f.name}
                        onChange={(e) => updateItem({ name: e.target.value })}
                      />
                      {f.at.map((n, j) => (
                        <label key={j}>
                          {j ? 'Y' : 'X'}
                          <input
                            type="number"
                            disabled={f.locked}
                            value={n}
                            onChange={(e) =>
                              updateItem({
                                at: j ? [f.at[0], +e.target.value] : [+e.target.value, f.at[1]],
                              })
                            }
                          />
                        </label>
                      ))}
                      <button
                        aria-pressed={f.locked}
                        onClick={() => updateItem({ locked: !f.locked })}
                      >
                        锁定
                      </button>
                      <button
                        disabled={f.locked}
                        onClick={() =>
                          changeRoom({ furniture: room.furniture?.filter((o) => o !== f) })
                        }
                      >
                        移除
                      </button>
                    </div>
                  )
                })}
                <div className="atlas-bar">
                  <select
                    aria-label="地面风格"
                    value={room.tile ? 'ai' : room.texture?.join(',') || ''}
                    onChange={(e) => {
                      changeRoom({
                        tile: '',
                        texture: e.target.value ? e.target.value.split(',') : [],
                      })
                    }}
                  >
                    <option value="">默认地面</option>
                    {room.tile && (
                      <option disabled value="ai">
                        AI 材质
                      </option>
                    )}
                    <option value="#634b35,#765a40">木板</option>
                    <option value="#494b50,#545659">石砖</option>
                  </select>
                  <label>
                    风格
                    <input
                      maxLength={240}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                    />
                  </label>
                  <button disabled={!prompt.trim()} onClick={() => void run('paint')}>
                    AI 材质
                  </button>
                </div>
              </details>
              <details className="map-fold">
                <summary>
                  <LuChevronRight />
                  出处与待核对项 · {plan.notes.length}
                </summary>
                {[room.source, door?.source, ...plan.notes].map((s, i) => s && <p key={i}>{s}</p>)}
              </details>
            </div>
          )}
        </div>
      </fieldset>
    </div>
  )
}
