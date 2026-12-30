import { useEffect, useMemo, useRef, useState } from 'react'
import { mediaUrl } from '../../api'
import { field, type Point, type PieceAction } from './battleGrid'
import { Ground } from './BattleGround'
import type { LiveBoard } from './store'
import './exploration.css'
import './battle.css'

type Unit = LiveBoard['units'][number]
const actions = { move: '移动', melee: '近战', ranged: '远程', spell: '施法', other: '其他' }
const coord = (v: number) => 'clamp(16px,' + v + '%,100% - 16px)'
const place = (p: Point) => ({ left: coord(p.x), top: coord(p.y) })
const fmt = (n: number) => +n.toFixed(2)
const label = (u: Unit) =>
  [
    u.mine ? '自己' : u.side,
    u.number,
    u.invisible && !u.mine ? '隐形' : '',
    u.dead ? '死亡' : u.down ? '失去行动能力' : u.active ? '当前行动' : '',
    ...(u.conditions ?? []),
  ]
    .filter(Boolean)
    .join(' · ')
type Props = { board: LiveBoard; pending: boolean; submit?: (a: PieceAction, text: string) => void }

export default function LiveDeployment({ board: b, pending, submit }: Props) {
  const map = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const previous = useRef(b)
  const drag = useRef<Point | null>(null)
  const [broken, fail] = useState(false)
  const [aspect, setAspect] = useState<number>()
  const [speed, rate] = useState(1)
  const [follow, track] = useState(false)
  const [draft, set] = useState<{
    rev?: string
    kind: PieceAction['kind']
    point?: Point
    target?: number
  }>()
  const [shape, form] = useState<'circle' | 'line' | 'cone'>('circle')
  const [radius, size] = useState<number>()
  const [note, describe] = useState('')
  const me = b.units.find((u) => u.mine),
    active = b.units.find((u) => u.active)
  const enabled = !!(me && b.canAct && submit && !pending && b.revision && !broken)
  const selected = enabled && draft?.rev === b.revision ? draft : undefined
  const g = b.grid
  const geo = useMemo(() => g && field(g), [g])
  const kind = selected?.kind ?? 'move'
  const limit = g?.mode === 'strict' && b.round ? b.remaining : undefined
  const moving = !!selected && kind === 'move'
  const routes = useMemo(
    () => (moving && me ? geo?.routes(me, b.units, limit ?? Infinity) : undefined),
    [moving, me, geo, b.units, limit]
  )
  const target = b.units.find((u) => u.number && u.number === selected?.target)
  const point = target ?? selected?.point
  const route = point && routes?.to(point)
  const dest = route?.path.at(-1) ?? point
  const aim = me && point && geo?.aim(me, point)
  const max =
    kind === 'melee'
      ? (b.reach ?? g?.scale)
      : kind === 'spell'
        ? b.spell
        : kind === 'ranged'
          ? b.range
          : undefined
  const problem =
    b.acted && kind !== 'move' && kind !== 'other'
      ? '本回合攻击已结算'
      : kind === 'move'
        ? g && (!route || (b.round && route.cost > (b.remaining ?? Infinity) + 1e-7))
          ? g.mode === 'assist'
            ? '需主持裁定'
            : '不可到达或移动力不足'
          : ''
        : kind === 'other'
          ? ''
          : !target && kind !== 'spell'
            ? '请选择目标'
            : aim && !aim.sight
              ? '视线受阻'
              : aim && max !== undefined && aim.distance > max
                ? '超出射程'
                : ''
  const invalid =
    !!problem &&
    ((b.acted && kind !== 'move') ||
      g?.mode === 'strict' ||
      (!target && ['melee', 'ranged'].includes(kind)))
  const amount = radius ?? (g?.scale ?? 1) * 3
  const reaction =
    route &&
    me &&
    geo &&
    b.round &&
    !me.conditions?.includes('撤离') &&
    b.units.some(
      (u) =>
        u.threat &&
        !u.down &&
        route.path.some((p, i) => {
          const start = i ? route.path[i - 1] : me
          const before = geo.aim(u, start)
          return before.sight && before.distance <= u.threat! && geo.aim(u, p).distance > u.threat!
        })
    )
  const status =
    point && g && aim
      ? kind === 'move' && route
        ? '消耗 ' +
          fmt(route.cost) +
          g.unit +
          (b.round ? ' · 余 ' + fmt(Math.max(0, (b.remaining ?? 0) - route.cost)) + g.unit : '')
        : '距离 ' + fmt(aim.distance) + g.unit + (aim.cover ? ' · 掩体' : '')
      : ''
  function cancel() {
    set(undefined)
    describe('')
    map.current
      ?.querySelector<HTMLButtonElement>('[data-mine=true]')
      ?.focus({ preventScroll: true })
  }
  function choose(p: Point, u?: Unit) {
    if (!enabled) return
    set({
      rev: b.revision,
      kind: u ? (selected && kind !== 'move' ? kind : 'melee') : kind,
      point: p,
      target: u?.number,
    })
  }
  function send() {
    if (!enabled || !dest || invalid || !b.revision || (kind === 'other' && !note.trim())) return
    const text =
      '【战斗 · ' +
      actions[kind] +
      '】' +
      (target ? label(target) : '落点 ' + fmt(dest.x) + '%, ' + fmt(dest.y) + '%') +
      ' ' +
      status +
      (kind === 'spell' && g
        ? ' · ' + { line: '直线', circle: '圆形', cone: '锥形' }[shape] + amount + g.unit
        : '') +
      ' ' +
      note.trim()
    submit?.(
      {
        kind,
        revision: b.revision,
        x: dest.x,
        y: dest.y,
        target: target?.number,
        ...(kind === 'spell' ? { shape, size: amount } : {}),
      },
      text.trim()
    )
    cancel()
  }
  function location(e: React.PointerEvent | React.MouseEvent) {
    const r = map.current!.getBoundingClientRect()
    const pct = (v: number) => Math.min(100, Math.max(0, v * 100))
    return { x: pct((e.clientX - r.left) / r.width), y: pct((e.clientY - r.top) / r.height) }
  }
  useEffect(() => {
    const old = previous.current
    previous.current = b
    const el = map.current
    if (!el) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (follow && active && viewport.current) {
      const view = viewport.current
      view.scrollTo({
        left: (el.clientWidth * active.x) / 100 - view.clientWidth / 2,
        top: (el.clientHeight * active.y) / 100 - view.clientHeight / 2,
        behavior: reduce || !speed ? 'instant' : 'smooth',
      })
    }
    if (!speed || reduce) {
      el.getAnimations?.({ subtree: true }).forEach((a) => a.cancel())
      return
    }
    if (old === b || old.image !== b.image) return
    for (const u of b.units) {
      const from = old.units.find((v) => v.number === u.number)
      if (!from || !u.number || (from.x === u.x && from.y === u.y)) continue
      const path = b.paths?.[u.number] ?? [u]
      const node = el.querySelector<HTMLElement>('[data-piece="' + u.number + '"]')
      node?.animate?.([from, ...path].map(place), {
        duration: Math.min(1200, 160 * path.length) / speed,
        easing: 'ease-out',
      })
    }
  }, [active, b, follow, speed, aspect])
  const center = me && geo?.center(geo.cell(me))
  const end = point && geo?.center(geo.cell(point))
  const shot = b.shot?.map((n) => b.units.find((u) => u.number === n))
  const heading = active
    ? label(active) + (b.acted ? ' · 已攻击' : '')
    : b.round
      ? '等待行动'
      : '探索'
  return (
    <figure
      className="kit-live tactical fade-in"
      aria-label="当前站位"
      data-rate={speed}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && selected) {
          e.stopPropagation()
          cancel()
          return
        }
        if (!enabled || !me || !(e.target as HTMLElement).closest('.kit-board')) return
        const delta = (
          { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<
            string,
            number[]
          >
        )[e.key]
        if (!delta) return
        e.preventDefault()
        const start = point ?? me
        const clamp = (v: number) => Math.min(100, Math.max(0, v))
        choose({
          x: clamp(start.x + (delta[0] * 100) / (g?.w ?? 50)),
          y: clamp(start.y + (delta[1] * 100) / (g?.h ?? 50)),
        })
      }}
    >
      <figcaption className="battle-tools">
        <span aria-live="polite">
          {b.round ? '第 ' + b.round + ' 轮 · ' : ''}
          {heading}
          {pending ? ' · 结算中' : ''}
        </span>
        <button
          type="button"
          aria-pressed={follow}
          title="放大并跟随行动者"
          onClick={() => track(!follow)}
        >
          跟随
        </button>
        <button
          type="button"
          title="切换动效速度"
          onClick={() => rate(speed === 1 ? 2 : speed === 2 ? 0 : 1)}
        >
          {speed ? speed + '×' : '跳过动效'}
        </button>
      </figcaption>
      {broken ? (
        <div role="alert">
          地图加载失败{' '}
          <button type="button" onClick={() => fail(false)}>
            重试
          </button>
        </div>
      ) : (
        <div
          ref={viewport}
          className="battle-scroll"
          data-follow={follow}
          style={{ maxWidth: !follow && aspect ? Math.max(30, 58 * aspect) + 'dvh' : undefined }}
        >
          <div ref={map} className="kit-board">
            <img
              draggable={false}
              onLoad={({ currentTarget: img }) => setAspect(img.naturalWidth / img.naturalHeight)}
              onError={() => fail(true)}
              src={mediaUrl(
                '/maps/' + encodeURIComponent(b.image) + (g?.vtt ? '/vtt/image' : '/file')
              )}
              alt="场景地图"
            />
            <button
              type="button"
              className="battle-floor"
              aria-label="选择落点，可用方向键微调"
              disabled={!enabled}
              onClick={(e) => {
                if (e.detail) choose(location(e))
                else if (me && !selected) set({ rev: b.revision, kind: 'move' })
              }}
            />
            {geo && g && (
              <svg aria-hidden="true" viewBox={geo.viewBox} preserveAspectRatio="none">
                <Ground grid={g} />
                {routes && (
                  <path
                    className="battle-reach"
                    d={routes.cells
                      .map(
                        (i) => 'M' + (i % geo.cols) + ' ' + Math.floor(i / geo.cols) + 'h1v1h-1z'
                      )
                      .join('')}
                  />
                )}
                {center && selected && max && (
                  <rect
                    className="battle-range"
                    x={center.x - Math.floor(max / g.scale) - 0.5}
                    y={center.y - Math.floor(max / g.scale) - 0.5}
                    width={Math.floor(max / g.scale) * 2 + 1}
                    height={Math.floor(max / g.scale) * 2 + 1}
                  />
                )}
                {center && end && kind === 'spell' && (
                  <g className="battle-area">
                    {shape === 'circle' ? (
                      <circle cx={end.x} cy={end.y} r={amount / g.scale} />
                    ) : (
                      <g
                        transform={
                          'translate(' +
                          center.x +
                          ' ' +
                          center.y +
                          ') rotate(' +
                          (Math.atan2(end.y - center.y, end.x - center.x) * 180) / Math.PI +
                          ')'
                        }
                      >
                        {shape === 'line' ? (
                          <rect y={-0.5} width={amount / g.scale} height={1} />
                        ) : (
                          <path
                            d={
                              'M0 0L' +
                              amount / g.scale +
                              ' ' +
                              amount / g.scale / 2 +
                              'v-' +
                              amount / g.scale +
                              'Z'
                            }
                          />
                        )}
                      </g>
                    )}
                  </g>
                )}
              </svg>
            )}
            <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
              {me && dest && (
                <polyline
                  className="battle-path"
                  points={[me, ...(route?.path ?? [dest])].map((p) => p.x + ',' + p.y).join(' ')}
                />
              )}
              {shot?.[0] && shot[1] && (
                <line
                  key={b.event}
                  className="battle-shot"
                  x1={shot[0].x}
                  y1={shot[0].y}
                  x2={shot[1].x}
                  y2={shot[1].y}
                />
              )}
            </svg>
            {dest && !target && <span style={place(dest)} className="battle-pin" />}
            {b.units.map((u, i) => {
              const title = u.number ? label(u) : u.side + ' ' + (i + 1)
              const n = u.number ?? i + 1,
                delta = b.changes?.[n]
              return (
                <button
                  type="button"
                  key={n}
                  data-piece={n}
                  data-mine={u.mine}
                  className="kit-marker"
                  data-side={u.side}
                  data-down={u.down}
                  aria-current={u.active}
                  aria-pressed={u.mine ? !!selected : target === u}
                  aria-label={title}
                  title={title}
                  style={place(u)}
                  onPointerDown={(e) => {
                    if (enabled && u.mine && e.button === 0 && e.isPrimary) {
                      drag.current = { x: e.clientX, y: e.clientY }
                      e.currentTarget.setPointerCapture(e.pointerId)
                    }
                  }}
                  onPointerMove={(e) => {
                    if (
                      u.mine &&
                      drag.current &&
                      e.isPrimary &&
                      Math.hypot(drag.current.x - e.clientX, drag.current.y - e.clientY) > 5
                    )
                      set({ rev: b.revision, kind: 'move', point: location(e) })
                  }}
                  onPointerUp={(e) => {
                    if (u.mine && drag.current && e.isPrimary) {
                      if (
                        Math.hypot(drag.current.x - e.clientX, drag.current.y - e.clientY) <= 5 &&
                        enabled
                      )
                        set({ rev: b.revision, kind: 'move' })
                      drag.current = null
                    }
                  }}
                  onPointerCancel={() => {
                    drag.current = null
                    set(undefined)
                  }}
                  onClick={(e) => {
                    if (!enabled) return
                    if (!u.mine) choose(u, u)
                    else if (!e.detail) set({ rev: b.revision, kind: 'move' })
                  }}
                >
                  {n}
                  {u.token && (
                    <img
                      key={u.token}
                      draggable={false}
                      alt=""
                      onError={(e) => {
                        e.currentTarget.hidden = true
                      }}
                      src={mediaUrl('/tokens/' + encodeURIComponent(u.token) + '/thumbnail')}
                    />
                  )}
                  {u.down ? <b>{u.dead ? '亡' : '×'}</b> : u.invisible && <b>隐</b>}
                  {delta ? (
                    <strong key={b.event} data-heal={delta > 0}>
                      {delta > 0 ? '+' : ''}
                      {delta}
                    </strong>
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>
      )}
      <div className="atlas-fold" inert={!selected}>
        <div>
          <div className="battle-tools orders">
            <select
              aria-label="行动"
              value={kind}
              onChange={(e) =>
                set({
                  ...selected,
                  rev: b.revision,
                  kind: e.target.value as PieceAction['kind'],
                  ...(e.target.value === 'move' ? { point: undefined, target: undefined } : {}),
                })
              }
            >
              {Object.entries(actions).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            {kind === 'spell' && g && (
              <>
                <select
                  aria-label="范围形状"
                  value={shape}
                  onChange={(e) => form(e.target.value as typeof shape)}
                >
                  <option value="circle">圆形</option>
                  <option value="cone">锥形</option>
                  <option value="line">直线</option>
                </select>
                <input
                  aria-label={'范围大小（' + g.unit + '）'}
                  type="number"
                  min={0.01}
                  max={10000}
                  step="any"
                  value={amount}
                  onChange={(e) => size(Math.min(10000, Math.max(0.01, +e.target.value)))}
                />
              </>
            )}
            {kind !== 'move' && (
              <input
                aria-label="行动描述"
                placeholder={kind === 'spell' ? '法术名称' : '行动描述'}
                value={note}
                maxLength={180}
                onChange={(e) => describe(e.target.value)}
              />
            )}
            <span role="status">
              {status || (g && b.round ? '移动力 ' + fmt(b.remaining ?? 0) + g.unit : '选择落点')}
              {point && problem ? ' · ' + problem : ''}
              {reaction ? ' · 可能触发反应' : ''}
            </span>
            <button type="button" onClick={cancel}>
              取消
            </button>
            <button
              type="button"
              disabled={!dest || invalid || (kind === 'other' && !note.trim())}
              onClick={send}
            >
              确认{actions[kind]}
            </button>
          </div>
        </div>
      </div>
    </figure>
  )
}
