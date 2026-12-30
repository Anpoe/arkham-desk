import { useState } from 'react'
import {
  LuMap,
  LuChevronRight,
  LuArrowLeft,
  LuLayers,
  LuDoorOpen,
  LuEye,
  LuSwords,
  LuScanEye,
} from 'react-icons/lu'
import { mediaUrl } from '../../api'
import api from '../../api/client'
import { goldBtn, ghostBtn } from '../../components/characters/characterStyles'
import useExitPresence from '../../hooks/useExitPresence'
import { useTable } from './store'
import { AtlasCanvas, type PlayerMap, type Point, type Edge, type Area } from './AtlasCanvas'
import { prepRequestId } from './prepRequestId'

type Sheet = {
  projection?: {
    units: { x: number; y: number; side: string; number: number }[]
    grid: {
      w: number
      h: number
      walls: number[][]
      blocked: number[]
      rough: number[]
      cover: number[]
      scale: number
      unit: string
    }
  }
  id: string
  title: string
  kind: string
  variant: string
  page?: number
  mode: string
  status: string
  issues: string[]
  evidence?: string
  legend?: string
  note?: string
  battle: string
  enabled?: boolean
  scenes: string[]
  width?: number
  height?: number
  library_map_id?: string
  exits: { room: string; target: string; destination: string }[]
}
type Catalog = {
  version: string
  sheets: Sheet[]
  editable: boolean
  default: string
  pending?: string
  undo?: string
  extra: number
  scenes: { id: string; name: string; trigger: string; kind: string }[]
}
type Plan = {
  rooms: (Area & { source: string })[]
  links: (Edge & { secret: boolean; source: string; uncertain: boolean })[]
  grid: string
  start: string
  pixels: number
  offset: Point
  walls: [Point, Point][]
  lights: [Point, number][]
  portals: [Point, Point, boolean][]
  scale?: number
  unit: string
}
type Detail = {
  sheet: Sheet
  plan?: Plan
  image?: string
  url?: string
  error?: string
  trial?: { checks: string[]; player?: PlayerMap }
  proposal?: Detail
  proposal_id?: string
}
const tabs = [
  ['原图', LuLayers],
  ['探索', LuDoorOpen],
  ['战斗', LuSwords],
  ['玩家', LuEye],
  ['复核', LuScanEye],
] as const
export default function PrepMapShelf({ id, onOpen }: { id: string; onOpen: (v: boolean) => void }) {
  const { savedRevision, refreshSaved } = useTable()
  const [shareGrid, approveGrid] = useState(false)
  const [open, show] = useState(false),
    mounted = useExitPresence(open)
  const [catalog, put] = useState<Catalog>(),
    [current, choose] = useState<Detail>(),
    [after, toggle] = useState(false)
  const [section, tab] = useState('原图'),
    [filter, selectFilter] = useState('全部')
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [note, notify] = useState('')
  const [room, select] = useState(''),
    [door, link] = useState(''),
    [name, rename] = useState(''),
    [why, explain] = useState(''),
    [entry, start] = useState(''),
    [mode, setMode] = useState('参考'),
    [enable, authorize] = useState(false),
    [locked, lock] = useState(false),
    [secret, hide] = useState(false),
    [scene, bind] = useState<string[]>([])
  const [editSection, selectEdit] = useState('资料')
  const [level, changeLevel] = useState(''),
    [scale, measure] = useState(''),
    [unit, units] = useState('m')
  const [outgoing, setOutgoing] = useState<Sheet['exits']>([]),
    [from, leave] = useState(''),
    [to, arrive] = useState('')
  const [remote, setRemote] = useState<Detail>()
  const item = after && current?.proposal ? current.proposal : current
  const r = item?.sheet,
    p = item?.plan
  const active =
    p?.rooms.find((x) => x.id === room) || p?.rooms.find((x) => x.id === p.start) || p?.rooms[0]
  const url = item?.image
    ? 'data:image/jpeg;base64,' + item.image
    : item?.url
      ? mediaUrl(item.url)
      : ''
  const path = '/table/prep-tasks/' + id + '/maps/'
  async function inspect(key = '', action = '', body: object = {}) {
    wait(true)
    fail('')
    notify('')
    try {
      if (action) {
        const revision = await savedRevision?.(true)
        const res = (await api.post(path + action, {
          version: catalog?.version,
          request_id: prepRequestId(),
          revision,
          sheet: key,
          ...body,
        })) as { revision: number }
        if (revision !== undefined && res.revision !== revision) await refreshSaved?.(res.revision)
        notify(
          action === 'map_patch'
            ? '已生成修订预览'
            : action === 'apply'
              ? '已应用 · 开团前需重新试跑'
              : action === 'undo'
                ? '已撤销'
                : '已放弃修订'
        )
      }
      const data = (await api.post(path + 'map_list', {})) as Catalog
      put(data)
      if (!key) {
        choose(undefined)
        return
      }
      const d = (await api.post(path + 'map_inspect', { sheet: key })) as Detail
      approveGrid(false)
      choose(d)
      toggle(!!d.proposal)
      select('')
      link('')
      selectEdit('资料')
      changeLevel(d.sheet.variant)
      setOutgoing(d.sheet.exits)
      setRemote(undefined)
      leave('')
      arrive('')
      measure(d.plan?.scale?.toString() || '')
      units(d.plan?.unit || 'm')
      rename(d.sheet.title)
      start(d.plan?.start || '')
      explain('')
      authorize(!!d.sheet.enabled)
      setMode(d.sheet.mode)
      bind(d.sheet.scenes)
      if (!action) tab(d.image || d.url ? '原图' : d.plan ? '探索' : '复核')
      else tab('复核')
    } catch (e) {
      fail(e instanceof Error ? e.message : '未读取地图，请重试')
    } finally {
      wait(false)
    }
  }
  async function destination(key: string) {
    arrive('')
    setRemote(undefined)
    if (!key) return
    wait(true)
    fail('')
    try {
      setRemote((await api.post(path + 'map_inspect', { sheet: key })) as Detail)
    } catch (e) {
      fail(e instanceof Error ? e.message : '无法读取目标图面')
    } finally {
      wait(false)
    }
  }
  const list = catalog?.sheets || []
  return (
    <>
      <button
        type="button"
        style={ghostBtn}
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          show(!open)
          onOpen(!open)
          if (!open) void inspect()
        }}
      >
        <LuMap />
        地图准备 · 主持私有
      </button>
      {mounted && (
        <div className="pt-stack prep-delivery prep-maps" data-open={open} inert={!open}>
          {busy && <span role="status">核对图面…</span>}
          {error && <div role="alert">{error}</div>}
          {note && <span role="status">{note}</span>}
          {catalog && !r && (
            <>
              <div className="prep-switch" role="group" aria-label="筛选地图">
                {['全部', '待核', '可用'].map((x) => (
                  <button
                    type="button"
                    key={x}
                    aria-pressed={filter === x}
                    onClick={() => selectFilter(x)}
                  >
                    {x}
                  </button>
                ))}
              </div>
              <span className="prep-image-cost">
                {list.length} 张图面 · 待核 {list.filter((x) => x.issues.length).length} · 追加识图{' '}
                {catalog.extra} 次
              </span>
              <div className="prep-image-list">
                {list
                  .filter(
                    (x) => filter === '全部' || (filter === '待核' ? x.issues.length : x.enabled)
                  )
                  .sort(
                    (a, b) =>
                      Number(b.id === catalog.pending) - Number(a.id === catalog.pending) ||
                      Number(!!b.issues.length) - Number(!!a.issues.length)
                  )
                  .map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      className="prep-image-item"
                      disabled={busy}
                      onClick={() => void inspect(x.id)}
                    >
                      <LuMap />
                      <span>
                        <strong>{x.title}</strong>
                        <small>
                          {x.page ? '第 ' + x.page + ' 页 · ' : ''}
                          {x.variant} · {catalog.pending === x.id ? '待确认' : x.status}
                          {catalog.default === x.id ? ' · 起点' : ''}
                        </small>
                      </span>
                      <LuChevronRight />
                    </button>
                  ))}
              </div>
              {!list.length && <span>没有可用图面</span>}
            </>
          )}
          {catalog && r && (
            <>
              <div className="pt-row">
                <button
                  type="button"
                  disabled={busy}
                  style={ghostBtn}
                  onClick={() => {
                    choose(undefined)
                    fail('')
                    notify('')
                  }}
                >
                  <LuArrowLeft />
                  地图
                </button>
                <strong>{r.title}</strong>
              </div>
              {current?.proposal && (
                <div className="prep-switch" role="group" aria-label="修订对比">
                  {['修改前', '修改后'].map((label, i) => (
                    <button
                      type="button"
                      key={label}
                      aria-pressed={after === !!i}
                      onClick={() => {
                        toggle(!!i)
                        select('')
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <div className="prep-switch" role="group" aria-label="地图视图">
                {tabs.map(([label, Icon]) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={section === label}
                    onClick={() => tab(label)}
                  >
                    <Icon />
                    {label}
                  </button>
                ))}
              </div>
              <div className="pt-stack fade-in" key={section + String(after)}>
                {section === '原图' && (
                  <>
                    {url ? (
                      <div className="prep-image-preview">
                        <img
                          src={url}
                          alt={r.title}
                          onError={() => fail('底图加载失败，仍可查看区域和复核记录。')}
                        />
                      </div>
                    ) : (
                      <span>{item?.error || '无底图 · 仅供文字定位'}</span>
                    )}
                    <dl className="prep-image-facts">
                      {[
                        ['来源', r.kind + (r.page ? ' · 第 ' + r.page + ' 页' : '')],
                        ['版本', r.variant],
                        ['用途', r.mode],
                        ['依据', r.evidence],
                        ['图例', r.legend],
                        ['修订', r.note],
                      ].map(([k, v]) =>
                        v ? (
                          <div key={k}>
                            <dt>{k}</dt>
                            <dd>{v}</dd>
                          </div>
                        ) : null
                      )}
                    </dl>
                  </>
                )}
                {section === '探索' &&
                  (p && active ? (
                    <>
                      <AtlasCanvas
                        key={r.id + after}
                        map={{
                          rooms: p.rooms,
                          links: p.links,
                          grid: p.grid,
                          current: p.start,
                          focus: active.id,
                          tokens: [],
                        }}
                        select={select}
                        walls={p.walls}
                        lights={p.lights}
                        portals={p.portals}
                        background={
                          url && r.width && r.height
                            ? {
                                url,
                                w: r.width / p.pixels,
                                h: r.height / p.pixels,
                                x: -p.offset[0] / p.pixels,
                                y: -p.offset[1] / p.pixels,
                              }
                            : undefined
                        }
                      />
                      <label className="lb-field">
                        定位区域
                        <select value={active.id} onChange={(e) => select(e.target.value)}>
                          {p.rooms.map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.floor} 层 · {x.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      {active.source && <span>{active.source}</span>}
                      <dl className="prep-image-facts">
                        {p.links
                          .filter((x) => x.a === active.id || x.b === active.id)
                          .map((x) => (
                            <div key={x.id}>
                              <dt>
                                {x.uncertain
                                  ? '待核'
                                  : x.secret
                                    ? '暗门'
                                    : x.locked
                                      ? '上锁'
                                      : x.kind === 'stairs'
                                        ? '楼梯'
                                        : '连接'}
                              </dt>
                              <dd>
                                {
                                  p.rooms.find((y) => y.id === (x.a === active.id ? x.b : x.a))
                                    ?.name
                                }{' '}
                                · {x.source}
                              </dd>
                            </div>
                          ))}
                      </dl>
                    </>
                  ) : (
                    <span>缺少已核实的区域，请对照原图。</span>
                  ))}
                {section === '玩家' &&
                  (item?.trial?.player ? (
                    <>
                      <AtlasCanvas map={item.trial.player} select={() => {}} />
                      <span className="prep-image-cost">
                        入口视角 · {item.trial.player.rooms.length} 个已知区域 · 无原图
                      </span>
                    </>
                  ) : (
                    <span>没有可预览的入口，原图保持私有。</span>
                  ))}
                {section === '战斗' && r.projection && (
                  <>
                    {url && (
                      <div className="prep-image-preview">
                        <img src={url} alt="战斗预览" />
                        {r.projection.units.map((u) => (
                          <span
                            key={u.number}
                            className="prep-map-unit"
                            title={u.side}
                            style={{ left: u.x + '%', top: u.y + '%' }}
                          >
                            {u.number}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="prep-image-cost">
                      玩家可见 {r.projection.units.length} 个单位 · 墙线{' '}
                      {r.projection.grid.walls.length} · 障碍 {r.projection.grid.blocked.length} ·
                      掩体 {r.projection.grid.cover.length}
                    </div>
                  </>
                )}
                {section === '战斗' && (
                  <dl className="prep-image-facts">
                    <div>
                      <dt>布阵</dt>
                      <dd>{r.battle}</dd>
                    </div>
                    <div>
                      <dt>比例</dt>
                      <dd>
                        {r.projection
                          ? r.projection.grid.scale + ' ' + r.projection.grid.unit
                          : p?.scale
                            ? p.scale + ' ' + p.unit
                            : '未确认'}
                      </dd>
                    </div>
                    {catalog.scenes
                      .filter((x) => x.kind === 'battle' && r.scenes.includes(x.id))
                      .map((s) => (
                        <div key={s.id}>
                          <dt>{s.name}</dt>
                          <dd>{s.trigger}</dd>
                        </div>
                      ))}
                  </dl>
                )}
                {section === '复核' && (
                  <>
                    {r.issues.map((x, i) => (
                      <div key={i} role="status">
                        {x}
                      </div>
                    ))}
                    <div className="prep-image-cost">
                      {[r.status, ...(item?.trial?.checks || [])].join(' · ')}
                    </div>
                    {catalog.editable && !catalog.pending && (
                      <>
                        <div className="prep-switch" role="group" aria-label="修订分类">
                          {[
                            '资料',
                            ...(p ? ['入口', ...(r.kind === '文字' ? [] : ['校准']), '跨图'] : []),
                            ...(catalog.scenes.length ? ['场景'] : []),
                          ].map((x) => (
                            <button
                              type="button"
                              key={x}
                              aria-pressed={x === editSection}
                              onClick={() => selectEdit(x)}
                            >
                              {x}
                            </button>
                          ))}
                        </div>
                        <div className="pt-stack fade-in" key={editSection}>
                          {editSection === '资料' && (
                            <>
                              <div className="auto-limits">
                                <label className="lb-field">
                                  图面名称
                                  <input value={name} onChange={(e) => rename(e.target.value)} />
                                </label>
                                <label className="lb-field">
                                  用途
                                  <select value={mode} onChange={(e) => setMode(e.target.value)}>
                                    {['参考', '探索', '区域', '线索', '战斗'].map((x) => (
                                      <option key={x}>{x}</option>
                                    ))}
                                  </select>
                                </label>
                              </div>
                              <label className="lb-field">
                                版本标记
                                <input
                                  value={level}
                                  onChange={(e) => changeLevel(e.target.value)}
                                />
                              </label>
                            </>
                          )}
                          {editSection === '入口' && p && (
                            <>
                              <label className="lb-field">
                                探索入口
                                <select value={entry} onChange={(e) => start(e.target.value)}>
                                  {p.rooms.map((x) => (
                                    <option key={x.id} value={x.id}>
                                      {x.name} · {x.floor} 层
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {p.links.length > 0 && (
                                <label className="lb-field">
                                  修订通道
                                  <select
                                    value={door}
                                    onChange={(e) => {
                                      const v = p.links.find((x) => x.id === e.target.value)
                                      link(e.target.value)
                                      lock(!!v?.locked)
                                      hide(!!v?.secret)
                                    }}
                                  >
                                    <option value="">保持原状</option>
                                    {p.links.map((d) => (
                                      <option key={d.id} value={d.id}>
                                        {p.rooms.find((x) => x.id === d.a)?.name} →{' '}
                                        {p.rooms.find((x) => x.id === d.b)?.name} · {d.id}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                              {door && (
                                <div className="pt-row">
                                  <label>
                                    <input
                                      type="checkbox"
                                      checked={locked}
                                      onChange={(e) => lock(e.target.checked)}
                                    />{' '}
                                    上锁
                                  </label>
                                  <label>
                                    <input
                                      type="checkbox"
                                      checked={secret}
                                      onChange={(e) => hide(e.target.checked)}
                                    />{' '}
                                    隐藏
                                  </label>
                                </div>
                              )}
                            </>
                          )}
                          {editSection === '校准' && p && (
                            <>
                              <div className="auto-limits">
                                <label className="lb-field">
                                  每格距离
                                  <input
                                    type="number"
                                    min="0.01"
                                    max="1000"
                                    step="any"
                                    placeholder="未确认"
                                    value={scale}
                                    onChange={(e) => measure(e.target.value)}
                                  />
                                </label>
                                <label className="lb-field">
                                  单位
                                  <select value={unit} onChange={(e) => units(e.target.value)}>
                                    <option value="m">米</option>
                                    <option value="ft">英尺</option>
                                  </select>
                                </label>
                              </div>
                              <span className="prep-image-cost">
                                {p.pixels} 像素 / 格 · 偏移 {p.offset.join('，')}
                              </span>
                            </>
                          )}
                          {editSection === '跨图' && p && (
                            <>
                              {outgoing.map((x, i) => (
                                <div className="pt-row" key={i}>
                                  <span>
                                    {p.rooms.find((y) => y.id === x.room)?.name} →{' '}
                                    {list.find((y) => y.id === x.target)?.title}
                                  </span>
                                  <button
                                    type="button"
                                    style={ghostBtn}
                                    onClick={() => setOutgoing(outgoing.filter((_, j) => i !== j))}
                                  >
                                    移除
                                  </button>
                                </div>
                              ))}
                              <label className="lb-field">
                                出发区域
                                <select value={from} onChange={(e) => leave(e.target.value)}>
                                  <option value="">选择出发区域</option>
                                  {p.rooms.map((x) => (
                                    <option key={x.id} value={x.id}>
                                      {x.name} · {x.id}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="lb-field">
                                目标图面
                                <select
                                  disabled={busy}
                                  value={remote?.sheet.id || ''}
                                  onChange={(e) => void destination(e.target.value)}
                                >
                                  <option value="">选择已启用的图面</option>
                                  {list
                                    .filter((x) => x.id !== r.id && x.enabled)
                                    .map((x) => (
                                      <option key={x.id} value={x.id}>
                                        {x.title} · {x.variant}
                                      </option>
                                    ))}
                                </select>
                              </label>
                              {remote?.plan && (
                                <label className="lb-field">
                                  抵达区域
                                  <select value={to} onChange={(e) => arrive(e.target.value)}>
                                    <option value="">选择抵达区域</option>
                                    {remote.plan.rooms.map((x) => (
                                      <option key={x.id} value={x.id}>
                                        {x.name} · {x.id}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </>
                          )}
                          {editSection === '场景' && (
                            <>
                              {catalog.scenes.length > 0 && (
                                <>
                                  <strong>关联场景</strong>
                                  {catalog.scenes.map((x) => (
                                    <label key={x.id}>
                                      <input
                                        type="checkbox"
                                        checked={scene.includes(x.id)}
                                        onChange={(e) =>
                                          bind(
                                            e.target.checked
                                              ? [...scene, x.id]
                                              : scene.filter((s) => s !== x.id)
                                          )
                                        }
                                      />{' '}
                                      {x.name} · {x.trigger}
                                    </label>
                                  ))}
                                </>
                              )}
                            </>
                          )}
                        </div>
                        {p && (
                          <>
                            {(mode === '探索' || mode === '区域') && (
                              <label className="pt-row">
                                <input
                                  type="checkbox"
                                  checked={enable}
                                  onChange={(e) => authorize(e.target.checked)}
                                />
                                核对通过，设为新团探索起点
                              </label>
                            )}
                          </>
                        )}
                        <label className="lb-field">
                          修订依据
                          <input value={why} onChange={(e) => explain(e.target.value)} />
                        </label>
                        <div className="pt-row">
                          <button
                            type="button"
                            style={goldBtn}
                            disabled={
                              busy ||
                              !why.trim() ||
                              !name.trim() ||
                              (!!(remote || to || from) && !(remote && to && from))
                            }
                            onClick={() =>
                              void inspect(r.id, 'map_patch', {
                                title: name,
                                mode,
                                entry,
                                door,
                                ...(door ? { locked, secret } : {}),
                                variant: level || r.variant,
                                ...(p && (scale !== String(p.scale ?? '') || unit !== p.unit)
                                  ? { scale: scale ? Number(scale) : null, unit }
                                  : {}),
                                exits:
                                  remote && to && from
                                    ? [
                                        ...outgoing,
                                        {
                                          target: remote.sheet.id,
                                          room: from,
                                          destination: to,
                                          evidence: why,
                                        },
                                      ]
                                    : outgoing,
                                scenes: scene,
                                evidence: why,
                                enable: enable && (mode === '探索' || mode === '区域'),
                              })
                            }
                          >
                            预览修订
                          </button>
                          {catalog.undo === r.id && (
                            <button
                              type="button"
                              style={ghostBtn}
                              disabled={busy}
                              onClick={() => void inspect(r.id, 'undo')}
                            >
                              撤销上次修订
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
              {current?.proposal && (
                <>
                  {current.proposal.sheet.battle === '已验待授权' && (
                    <label className="pt-row">
                      <input
                        type="checkbox"
                        checked={shareGrid}
                        onChange={(e) => approveGrid(e.target.checked)}
                      />
                      允许触发战斗时公开整张底图、墙线和地形
                    </label>
                  )}
                  <span>
                    {current.proposal.sheet.note} ·{' '}
                    {current.proposal.sheet.enabled
                      ? '将替换新团起点'
                      : '保留为主持草稿，停用此图探索'}
                  </span>
                  <div className="pt-row">
                    <button
                      type="button"
                      style={goldBtn}
                      disabled={
                        busy ||
                        !after ||
                        (current.proposal.sheet.battle === '已验待授权' && !shareGrid)
                      }
                      onClick={() =>
                        void inspect(r.id, 'apply', {
                          entry: current.proposal_id,
                          share_grid: shareGrid,
                        })
                      }
                    >
                      应用修订
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      style={ghostBtn}
                      onClick={() => void inspect(r.id, 'reject', { entry: current.proposal_id })}
                    >
                      放弃修订
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </>
  )
}
