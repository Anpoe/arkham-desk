import { useLayoutEffect, useState, useRef, useEffect } from 'react'
import {
  LuMinus,
  LuPlus,
  LuRotateCcw,
  LuMove,
  LuMaximize,
  LuMinimize,
  LuPalette,
} from 'react-icons/lu'
import { clamp, IDENTITY } from '../../components/campaigns/wikiMap/mapGeometry'
import type { Entry } from './store'
type Point = { x: number; y: number }
export default function NoteMap({
  entries,
  people,
  planning,
  board,
  change,
  open,
}: {
  entries: Entry[]
  people: boolean
  planning: boolean
  board?: { from: string; to: string; pair: (a: string, b: string) => void }
  change: (e: Entry[]) => void
  open: (e: Entry) => void
}) {
  const colors = [
    'var(--gold)',
    'var(--type-token)',
    'var(--red)',
    'var(--type-book)',
    'var(--type-map)',
    'var(--type-model)',
    'var(--green)',
    'var(--variant)',
    'var(--type-audio)',
    'var(--text-dim)',
    'var(--blue)',
    'var(--amber)',
  ]
  const kinds = [
    '概览',
    '地点',
    '事件',
    '场景',
    '人物',
    '组织',
    '派系',
    '任务',
    '怪物',
    '线索',
    '传闻与线索',
    '时间线',
    '物品',
    '宝藏与物品',
    '随机表',
    '规则',
    '真相',
    '导入',
    '遭遇',
    '结局',
  ]
  const [view, set] = useState(IDENTITY)
  const [full, expand] = useState(false)
  const [from, start] = useState('')
  const [to, end] = useState('')
  const [label, name] = useState('')
  const [active, pick] = useState<{ id: string; i: number }>()
  const canvas = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id?: string; start: Point; origin: Point; pointer: number } | undefined>(
    undefined
  )
  const [live, move] = useState<{ id: string; p: Point }>()
  const [wire, draw] = useState<{ id: string; p: Point }>()
  const field = planning ? 'plan' : 'position'
  const nodes = entries.filter((e) => !people || e.kind === '人物')
  const [size, resize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = canvas.current!
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) resize({ w: el.clientWidth, h: el.clientHeight })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const columns = Math.max(
    1,
    Math.round(Math.sqrt((nodes.length * size.w * 175) / Math.max(1, size.h) / 294))
  )
  const positions = new Map(
    nodes.map((e, i) => [
      e.id,
      live?.id === e.id
        ? live.p
        : (e[field] ?? { x: 30 + (i % columns) * 294, y: 35 + Math.floor(i / columns) * 175 }),
    ])
  )
  const lines = planning ? 'branches' : 'links'
  function connect(remove = false) {
    if (!from || !to || from === to) return
    change(
      entries.map((a) => {
        if (a.id !== from) return a
        const links = [...(a[lines] ?? [])]
        const item = { to, label: label.trim() || (planning ? '下一幕' : '关联') }
        if (active) links.splice(active.i, 1, ...(remove ? [] : [item]))
        else links.push(item)
        return { ...a, [lines]: links }
      })
    )
    pick(undefined)
    name('')
    end('')
  }
  function fit() {
    const el = canvas.current
    if (!el || !positions.size) return set(IDENTITY)
    const points = [...positions.values()]
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y)
    const x = Math.min(...xs),
      y = Math.min(...ys)
    const w = Math.max(...xs) - x + 204,
      h = Math.max(...ys) - y + 106
    const scale = clamp(Math.min((el.clientWidth - 30) / w, (el.clientHeight - 30) / h), 0.15, 1)
    set({
      scale,
      x: (el.clientWidth - w * scale) / 2 - x * scale,
      y: (el.clientHeight - h * scale) / 2 - y * scale,
    })
  }
  // Frame the initial layout only, preserving manual pan and zoom during edits.
  useLayoutEffect(() => {
    fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, nodes.length])
  function zoom(factor: number, x = 150, y = 120) {
    set((v) => {
      const scale = clamp(v.scale * factor, 0.25, 2.5)
      return { scale, x: x - ((x - v.x) * scale) / v.scale, y: y - ((y - v.y) * scale) / v.scale }
    })
  }
  useEffect(() => {
    const el = canvas.current
    function wheel(e: WheelEvent) {
      if (!el) return
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      zoom(e.deltaY > 0 ? 0.9 : 1.1, e.clientX - rect.left, e.clientY - rect.top)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') expand(false)
    }
    el?.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', escape)
    return () => {
      el?.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', escape)
    }
  }, [])
  function choose(id: string, value: string) {
    return (
      <select
        aria-label={id}
        value={value}
        disabled={!!active}
        onChange={(e) => (id === '起点' ? start : end)(e.target.value)}
      >
        <option value="">{id}</option>
        {nodes.map((n) => (
          <option key={n.id} value={n.id}>
            {n.name}
          </option>
        ))}
      </select>
    )
  }
  return (
    <div className={'nm ' + (full ? 'nm-full' : '')}>
      <div className="row">
        {board && (
          <span className="board-caption">
            <LuMove />
            {nodes.length} 条已知信息
          </span>
        )}
        {!board && (
          <>
            {choose('起点', from)} → {choose('终点', to)}
            <input
              aria-label="关系说明"
              placeholder={planning ? '分支条件' : '关系说明'}
              value={label}
              onChange={(e) => name(e.target.value)}
            />
            <button disabled={!from || !to || from === to} onClick={() => connect()}>
              {active ? '更新连线' : '添加连线'}
            </button>
            {active && (
              <>
                <button onClick={() => connect(true)}>删除连线</button>
                <button
                  onClick={() => {
                    pick(undefined)
                    name('')
                    end('')
                  }}
                >
                  取消
                </button>
              </>
            )}
          </>
        )}
        <button aria-label="缩小" title="缩小" onClick={() => zoom(0.8)}>
          <LuMinus />
        </button>
        <span style={{ fontSize: 12, color: 'var(--text-dim)', minWidth: 38, textAlign: 'center' }}>
          {Math.round(view.scale * 100)}%
        </span>
        <button aria-label="放大" title="放大" onClick={() => zoom(1.25)}>
          <LuPlus />
        </button>
        <button aria-label="重置视图" title="重置视图" onClick={fit}>
          <LuRotateCcw />
        </button>
        {!board && (
          <button
            aria-label={full ? '退出全屏' : '全屏'}
            title={full ? '退出全屏' : '全屏'}
            onClick={() => expand(!full)}
          >
            {full ? <LuMinimize /> : <LuMaximize />}
          </button>
        )}
      </div>
      <div
        className="nm-canvas"
        ref={canvas}
        onPointerDown={(e) => {
          const target = e.target as HTMLElement
          const id = target.closest<HTMLElement>('[data-drag]')?.dataset.drag
          const port = target.closest<HTMLElement>('[data-port]')?.dataset.port
          if (board && port && e.button === 0) {
            const origin = positions.get(port)!
            e.currentTarget.setPointerCapture(e.pointerId)
            draw({ id: port, p: { x: origin.x + 184, y: origin.y + 18 } })
            return
          }
          if (e.button !== 0 || (!id && target.closest('button'))) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = {
            pointer: e.pointerId,
            id,
            origin: positions.get(id ?? '') ?? view,
            start: { x: e.clientX, y: e.clientY },
          }
        }}
        onPointerMove={(e) => {
          if (wire) {
            const rect = e.currentTarget.getBoundingClientRect()
            draw({
              ...wire,
              p: {
                x: (e.clientX - rect.left - view.x) / view.scale,
                y: (e.clientY - rect.top - view.y) / view.scale,
              },
            })
            return
          }
          const d = drag.current
          if (!d || d.pointer !== e.pointerId) return
          const scale = d.id ? view.scale : 1
          const p = {
            x: d.origin.x + (e.clientX - d.start.x) / scale,
            y: d.origin.y + (e.clientY - d.start.y) / scale,
          }
          if (d.id) move({ id: d.id, p })
          else set({ ...view, ...p })
        }}
        onPointerUp={(event) => {
          if (board && wire) {
            const dest = document
              .elementFromPoint(event.clientX, event.clientY)
              ?.closest<HTMLElement>('[data-node]')?.dataset.node
            if (dest) board.pair(wire.id, dest === wire.id ? '' : dest)
            draw(undefined)
            return
          }
          if (live) change(entries.map((e) => (e.id === live.id ? { ...e, [field]: live.p } : e)))
          drag.current = undefined
          move(undefined)
        }}
        onPointerCancel={() => {
          draw(undefined)
          drag.current = undefined
          move(undefined)
        }}
      >
        {!nodes.length && (
          <p>
            {board ? (
              '暂无已知线索'
            ) : (
              <>暂无{people ? '人物' : '条目'}，可通过上方「添加条目」创建。</>
            )}
          </p>
        )}
        <div
          style={{
            transformOrigin: '0 0',
            transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')',
          }}
        >
          <svg
            width="1"
            height="1"
            style={{ position: 'absolute', overflow: 'visible', pointerEvents: 'none' }}
          >
            <defs>
              <marker
                id="noteArrow"
                markerWidth="7"
                markerHeight="7"
                refX="6"
                refY="3"
                orient="auto"
              >
                <path d="M0,0 L6,3 L0,6" fill="var(--gold)" />
              </marker>
            </defs>
            {nodes.map((a) =>
              a[lines]?.map((l, i) => {
                const p = positions.get(a.id),
                  q = positions.get(l.to)
                if (!p || !q) return null
                const dx = q.x - p.x,
                  dy = q.y - p.y
                const r = Math.min(0.49, 1 / Math.max(Math.abs(dx) / 104, Math.abs(dy) / 55))
                return (
                  <line
                    key={a.id + ':' + i}
                    x1={p.x + 102}
                    y1={p.y + 53}
                    x2={q.x + 102 - dx * r}
                    y2={q.y + 53 - dy * r}
                    stroke="var(--gold)"
                    strokeWidth={1.6}
                    markerEnd="url(#noteArrow)"
                  />
                )
              })
            )}
            {board &&
              board.from &&
              board.to &&
              !entries.some(
                (e) => e.id === board.from && e.links?.some((l) => l.to === board.to)
              ) && (
                <line
                  x1={(positions.get(board.from)?.x ?? 0) + 102}
                  y1={(positions.get(board.from)?.y ?? 0) + 53}
                  x2={(positions.get(board.to)?.x ?? 0) + 102}
                  y2={(positions.get(board.to)?.y ?? 0) + 53}
                  stroke="var(--gold)"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                />
              )}
            {wire && (
              <line
                x1={(positions.get(wire.id)?.x ?? 0) + 184}
                y1={(positions.get(wire.id)?.y ?? 0) + 18}
                x2={wire.p.x}
                y2={wire.p.y}
                stroke="var(--gold)"
                strokeWidth={2}
                strokeDasharray="5 3"
              />
            )}
          </svg>
          {nodes.map((e) => {
            const p = positions.get(e.id)!
            const tint = e.tint ?? colors[Math.max(0, kinds.indexOf(e.kind))]
            return (
              <div
                data-node={e.id}
                data-picked={board && (board.from === e.id || board.to === e.id)}
                className={'nm-card ' + (planning ? 'nm-plan' : '')}
                key={e.id}
                style={{
                  left: p.x,
                  top: p.y,
                  borderTopColor: tint,
                  background:
                    'color-mix(in srgb, ' +
                    tint +
                    (board ? ' 7%, var(--bg-card))' : ' 23%, var(--bg-card))'),
                }}
              >
                <div
                  data-drag={e.id}
                  title="拖动卡片，或用方向键移动"
                  tabIndex={0}
                  role="group"
                  aria-label={'移动' + e.name}
                  onKeyDown={(event) => {
                    const n = event.shiftKey ? 40 : 8
                    const delta: Record<string, number[]> = {
                      ArrowLeft: [-n, 0],
                      ArrowRight: [n, 0],
                      ArrowUp: [0, -n],
                      ArrowDown: [0, n],
                    }
                    const d = delta[event.key]
                    if (!d) return
                    event.preventDefault()
                    change(
                      entries.map((a) =>
                        a === e ? { ...a, [field]: { x: p.x + d[0], y: p.y + d[1] } } : a
                      )
                    )
                  }}
                >
                  <LuMove size={13} />
                  {e.kind}
                  {!board && ' · ' + (e.identity || e.when || '备团笔记')}
                </div>
                {board && (
                  <button
                    className="nm-port"
                    data-port={e.id}
                    title="拖至另一张卡片以关联"
                    aria-label={'从' + e.name + '连线'}
                    onClick={() => board.pair(e.id, '')}
                  >
                    <LuPlus />
                  </button>
                )}
                {planning && (
                  <button
                    className="nm-tint"
                    aria-label={'切换颜色 ' + e.name}
                    title="切换颜色"
                    onClick={() =>
                      change(
                        entries.map((n) =>
                          n === e
                            ? {
                                ...n,
                                tint: colors[(colors.indexOf(tint) + 1) % colors.length],
                              }
                            : n
                        )
                      )
                    }
                  >
                    <LuPalette />
                  </button>
                )}
                <button
                  title={board ? '聚焦并选择 ' + e.name : undefined}
                  onClick={() => {
                    if (board)
                      set({ scale: 1, x: size.w / 2 - p.x - 102, y: size.h / 2 - p.y - 53 })
                    expand(false)
                    open(e)
                  }}
                >
                  <strong>{e.name}</strong>
                  <span>{e.text}</span>
                </button>
              </div>
            )
          })}
          {nodes.map((a) =>
            a[lines]?.map((l, i) => {
              const p = positions.get(a.id),
                q = positions.get(l.to)
              if (!p || !q) return null
              return (
                <button
                  className="nm-edge"
                  key={a.id + ':' + i}
                  title={a.name + ' → ' + l.label}
                  style={{ left: p.x * 0.55 + q.x * 0.45 + 102, top: p.y * 0.55 + q.y * 0.45 + 53 }}
                  onClick={() => {
                    if (board) return board.pair(a.id, l.to)
                    pick({ id: a.id, i })
                    start(a.id)
                    end(l.to)
                    name(l.label)
                  }}
                >
                  {l.label || '关联'}
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
