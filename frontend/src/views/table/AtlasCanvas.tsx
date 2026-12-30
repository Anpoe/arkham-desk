import { useId, useRef, useState } from 'react'
import { LuLocateFixed, LuMinus, LuPlus } from 'react-icons/lu'
import './exploration.css'

export type Point = [number, number]
export type Area = {
  id: string
  name: string
  floor: number
  points: Point[]
  visible?: boolean
  art?: string
  tile?: string
  texture?: string[]
  mark?: string
  furniture?: { at: Point; name: string; locked: boolean }[]
}
export type Edge = {
  a: string
  b: string | null
  kind: string
  id: string
  name?: string
  opened?: boolean
  locked?: boolean
  canMove?: boolean
  via?: Point
}
export type PlayerMap = {
  scene?: string
  rooms: Area[]
  links: Edge[]
  current: string
  focus: string
  grid: string
  scale?: number | null
  unit?: string
  tokens: { at?: Point; room: string; name: string; current?: boolean }[]
}
export const center = (r: Area): Point =>
  [0, 1].map((i) => r.points.reduce((s, p) => s + p[i], 0) / r.points.length) as Point
export function AtlasCanvas({
  map,
  select,
  draw,
  draft = [],
  overlay = false,
  background,
  portals = [],
  walls = [],
  lights = [],
}: {
  map: PlayerMap
  select: (id: string) => void
  draw?: (p: Point) => void
  draft?: Point[]
  overlay?: boolean
  background?: { url: string; x: number; y: number; w: number; h: number }
  portals?: [Point, Point, boolean][]
  walls?: [Point, Point][]
  lights?: [Point, number][]
}) {
  const prefix = useId()
  const [camera, setCamera] = useState<{ x: number; y: number; zoom: number }>()
  const fingers = useRef(new Map<number, Point>())
  const moved = useRef(false)
  const active = map.rooms.find((r) => r.id === map.focus) ?? map.rooms[0]
  const rooms = map.rooms.filter((r) => r.floor === active.floor)
  const points = rooms.flatMap((r) => r.points)
  const xs = points.map((p) => p[0])
  const w = background
    ? Math.max(background.w, background.h / 0.48) * 1.04
    : Math.max(13, Math.min(42, Math.max(...xs) - Math.min(...xs) + 6))
  const [cx, cy] = center(active)
  const auto = background
    ? { x: background.x + background.w / 2, y: background.y + background.h / 2, zoom: 1 }
    : {
        x: Math.max(...xs) - Math.min(...xs) + 4 < w ? (Math.min(...xs) + Math.max(...xs)) / 2 : cx,
        y: cy,
        zoom: 1,
      }
  const cam = camera ?? auto
  const width = w / cam.zoom,
    height = width * 0.48
  const zoom = (by: number) =>
    setCamera({ ...cam, zoom: Math.min(8, Math.max(0.2, cam.zoom * by)) })
  function gesture() {
    const [a, b] = Array.from(fingers.current.values())
    return b
      ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1])]
      : [...a, 0]
  }
  const grid = prefix + 'grid'
  return (
    <div className="atlas-stage">
      <svg
        className="atlas-canvas"
        aria-label="区域平面图"
        role="img"
        preserveAspectRatio={overlay ? 'none' : undefined}
        viewBox={
          overlay && background
            ? [background.x, background.y, background.w, background.h].join(' ')
            : [cam.x - width / 2, cam.y - height / 2, width, height].join(' ')
        }
        onPointerDown={(e) => {
          if (!fingers.current.size) moved.current = false
          fingers.current.set(e.pointerId, [e.clientX, e.clientY])
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const old = fingers.current.get(e.pointerId)
          if (!old || (!moved.current && Math.hypot(e.clientX - old[0], e.clientY - old[1]) < 4))
            return
          moved.current = true
          const [x, y, d] = gesture()
          fingers.current.set(e.pointerId, [e.clientX, e.clientY])
          const [nx, ny, nd] = gesture()
          const scale = e.currentTarget.getScreenCTM()?.a || 1
          if (overlay) return
          setCamera({
            ...cam,
            x: cam.x - (nx - x) / scale,
            y: cam.y - (ny - y) / scale,
            zoom: d ? Math.min(8, Math.max(0.2, (cam.zoom * nd) / d)) : cam.zoom,
          })
        }}
        onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
        onPointerUp={(e) => {
          fingers.current.delete(e.pointerId)
          if (moved.current) return
          const ctm = e.currentTarget.getScreenCTM()
          if (!ctm) return
          const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
          if (draw) draw([p.x, p.y])
          else {
            const id = document
              .elementFromPoint(e.clientX, e.clientY)
              ?.closest('[data-room]')
              ?.getAttribute('data-room')
            if (id) select(id)
          }
        }}
      >
        <defs>
          <pattern
            id={grid}
            width={map.grid === 'hex' ? 1.732 : 1}
            height={map.grid === 'hex' ? 3 : 1}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={
                map.grid === 'hex'
                  ? 'M0 .5 .866 0 1.732 .5V1.5L.866 2 0 1.5Z M.866 2V3'
                  : 'M0 1V0H1'
              }
              fill="none"
              stroke="currentColor"
              opacity=".26"
              strokeWidth=".035"
            />
          </pattern>
        </defs>
        {!overlay && background && (
          <image
            href={background.url}
            x={background.x}
            y={background.y}
            width={background.w}
            height={background.h}
          />
        )}
        {map.links.map((d) => {
          const a = rooms.find((r) => r.id === d.a),
            b = rooms.find((r) => r.id === d.b)
          if (!a) return null
          if (!b) {
            const doors = map.links.filter((x) => x.a === a.id && !rooms.some((r) => r.id === x.b))
            const index = doors.indexOf(d)
            const x = d.via?.[0] ?? Math.max(...a.points.map((p) => p[0])) + 0.7
            const y = d.via?.[1] ?? center(a)[1] + (index - (doors.length - 1) / 2) * 0.95
            return (
              <g key={d.id} transform={'translate(' + x + ' ' + y + ')'} fill="var(--gold)">
                <path
                  stroke="currentColor"
                  fill="none"
                  strokeWidth=".06"
                  d={
                    d.kind === 'stairs'
                      ? 'M-.45 .3h.3v-.25h.3V-.2h.3V-.45'
                      : 'M-.38 .35v-.8h.76v.8M-.38 .35h.76'
                  }
                />
                <text fontSize=".42" textAnchor="middle" y=".13">
                  {map.links.filter((l) => l.a === a.id && l.opened !== undefined).indexOf(d) + 1}
                </text>
              </g>
            )
          }
          const u = center(a),
            v = center(b),
            p = d.via ?? [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2]
          return (
            <g key={d.id} stroke="var(--gold)" fill="none">
              <polyline
                points={[u, p, v].join(' ')}
                strokeWidth=".12"
                strokeDasharray={d.opened ? '' : '.25 .16'}
              />
              <rect
                x={p[0] - 0.24}
                y={p[1] - 0.24}
                width=".48"
                height=".48"
                strokeWidth=".07"
                fill={d.opened ? 'var(--bg-card)' : 'var(--gold)'}
              />
            </g>
          )
        })}
        {rooms.map((r, i) => {
          const [x, y] = center(r),
            texture = prefix + i,
            here = r.id === map.current
          const occupants = map.tokens.filter((t) => t.room === r.id)
          const tokens = occupants.filter((t) => !t.at)
          const size = Math.min(
            0.78,
            Math.max(
              0.22,
              (Math.max(...r.points.map((p) => p[0])) - Math.min(...r.points.map((p) => p[0]))) / 7
            )
          )
          return (
            <g key={r.id} data-room={r.id} opacity={r.visible === false && !here ? 0.5 : 1}>
              {r.tile && (
                <pattern id={texture} width="3" height="3" patternUnits="userSpaceOnUse">
                  <image href={'data:image/png;base64,' + r.tile} width="3" height="3" />
                </pattern>
              )}
              {!r.tile && !!r.texture?.length && (
                <pattern id={texture} width="2" height="2" patternUnits="userSpaceOnUse">
                  {r.texture.map((color, j) => (
                    <rect
                      key={j}
                      x={j % 2}
                      y={(Math.floor(j / 2) * 2) / Math.ceil(r.texture!.length / 2)}
                      width="1"
                      height={2 / Math.ceil(r.texture!.length / 2)}
                      fill={color}
                    />
                  ))}
                </pattern>
              )}
              <polygon
                points={r.points.join(' ')}
                stroke={here ? 'var(--gold)' : 'var(--text-muted)'}
                strokeWidth={here ? 0.13 : 0.075}
                fillOpacity={background ? 0.5 : 1}
                fill={
                  r.tile || r.texture?.length
                    ? 'url(#' + texture + ')'
                    : here
                      ? '#51432f'
                      : '#343941'
                }
              />
              {map.grid !== 'free' && (
                <polygon points={r.points.join(' ')} fill={'url(#' + grid + ')'} />
              )}
              {r.furniture?.map((f, j) => (
                <g key={j}>
                  <rect
                    x={f.at[0] - 0.45}
                    y={f.at[1] - 0.28}
                    width=".9"
                    height=".56"
                    stroke="var(--gold)"
                    strokeWidth=".04"
                    fill="#493930"
                  />
                  <title>{f.name}</title>
                </g>
              ))}
              <g
                textAnchor="middle"
                fontSize={size}
                fill="#fff5dc"
                stroke="#221e19"
                strokeWidth=".07"
                paintOrder="stroke"
              >
                <text x={x} y={y}>
                  {r.name.slice(0, 6)}
                  {r.name.length > 6 ? '…' : ''}
                </text>
                {tokens.length > 0 && (
                  <text x={x} y={y + size * 1.45}>
                    {tokens
                      .map((t) => (t.current ? '◆ ' : '') + t.name)
                      .join(' · ')
                      .slice(0, 12)}
                  </text>
                )}
                {occupants.map(
                  (t, i) =>
                    t.at && (
                      <g
                        key={i}
                        style={{ transform: 'translate(' + t.at[0] + 'px,' + t.at[1] + 'px)' }}
                        className="atlas-token"
                      >
                        <circle
                          r=".38"
                          fill={t.current ? '#b68837' : '#252020'}
                          stroke="var(--gold)"
                          strokeWidth=".055"
                        />
                        <text y=".14" fontSize=".4">
                          {t.name.slice(0, 1)}
                        </text>
                        <title>{t.name}</title>
                      </g>
                    )
                )}
                {r.mark && (
                  <text x={x} y={y - size * 1.5}>
                    {r.mark.slice(0, 9)}
                  </text>
                )}
              </g>
            </g>
          )
        })}
        {walls.map((l, i) => (
          <polyline key={i} points={l.join(' ')} fill="none" stroke="#e1bb74" strokeWidth=".08" />
        ))}
        {portals.map(([a, b, closed], i) => (
          <polyline
            key={i}
            points={[a, b].join(' ')}
            fill="none"
            stroke={closed ? '#da9855' : '#8dc1d8'}
            strokeWidth=".18"
          />
        ))}
        {lights.map(([[x, y], radius], i) => (
          <circle key={i} cx={x} cy={y} r={radius} fill="#e1bb7426" />
        ))}
        <polyline points={draft.join(' ')} stroke="var(--gold)" strokeWidth=".11" fill="none" />
        {draft.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r=".13" fill="var(--gold)" />
        ))}
      </svg>
      {!overlay && (
        <div className="atlas-zoom">
          {[
            [-1, LuMinus, '缩小'],
            [0, LuLocateFixed, '跟随定位'],
            [1, LuPlus, '放大'],
          ].map(([n, Icon, name]) => {
            const Glyph = Icon as typeof LuPlus
            return (
              <button
                key={String(name)}
                aria-label={String(name)}
                title={String(name)}
                type="button"
                onClick={() => (n ? zoom(Number(n) > 0 ? 1.3 : 1 / 1.3) : setCamera(undefined))}
              >
                <Glyph />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
