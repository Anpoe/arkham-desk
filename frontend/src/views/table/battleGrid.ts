import type { LiveBoard } from './store'

export type Point = { x: number; y: number }
export type Grid = {
  source: string
  vtt?: boolean
  mode: 'strict' | 'assist'
  unit: '英尺' | '米' | '格'
  scale: number
  w: number
  h: number
  ox: number
  oy: number
  walls: number[][]
  rough: number[]
  cover: number[]
  blocked: number[]
}
export type PieceAction = Point & {
  kind: 'move' | 'melee' | 'ranged' | 'spell' | 'other'
  revision: string
  target?: number
  shape?: 'circle' | 'cone' | 'line'
  size?: number
}

function crosses(a: Point, b: Point, c: Point, d: Point) {
  const side = (p: Point, q: Point, r: Point) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  return (
    side(a, b, c) * side(a, b, d) <= 0 &&
    side(c, d, a) * side(c, d, b) <= 0 &&
    (['x', 'y'] as const).every(
      (k) =>
        Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])) <=
        Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k]))
    )
  )
}

export function field(g: Grid) {
  const cols = Math.ceil(g.w + g.ox),
    rows = Math.ceil(g.h + g.oy)
  const cell = (p: Point) =>
    Math.floor(g.ox + Math.min(g.w - 1e-8, (p.x * g.w) / 100)) +
    cols * Math.floor(g.oy + Math.min(g.h - 1e-8, (p.y * g.h) / 100))
  const mid = (n: number, o: number, d: number) => (Math.max(n, o) + Math.min(n + 1, o + d)) / 2
  const center = (i: number) => ({
    x: mid(i % cols, g.ox, g.w),
    y: mid(Math.floor(i / cols), g.oy, g.h),
  })
  const position = (i: number) => ({
    x: ((center(i).x - g.ox) * 100) / g.w,
    y: ((center(i).y - g.oy) * 100) / g.h,
  })
  const rough = new Set(g.rough),
    blocked = new Set(g.blocked)
  const line = (a: Point, b: Point) =>
    !g.walls.some(([x, y, u, v]) => crosses(a, b, { x, y }, { x: u, y: v }))
  const buckets = new Map<number, number[][]>()
  for (const wall of g.walls) {
    const [x, y, u, v] = wall
    for (
      let i = Math.floor(Math.max(0, Math.min(x, u)) / 8);
      i <= Math.min(cols, Math.max(x, u)) / 8;
      i++
    ) {
      for (
        let j = Math.floor(Math.max(0, Math.min(y, v)) / 8);
        j <= Math.min(rows, Math.max(y, v)) / 8;
        j++
      ) {
        const k = i + j * 32
        if (!buckets.has(k)) buckets.set(k, [])
        buckets.get(k)!.push(wall)
      }
    }
  }
  const edges = new Map<number, boolean>()
  function clear(i: number, j: number) {
    if (blocked.has(i) || blocked.has(j)) return false
    if (!g.walls.length) return true
    const key = Math.min(i, j) * 32768 + Math.max(i, j)
    if (edges.has(key)) return edges.get(key)!
    const a = center(i),
      b = center(j)
    for (let col = Math.floor(Math.min(a.x, b.x) / 8); col <= Math.max(a.x, b.x) / 8; col++) {
      for (let row = Math.floor(Math.min(a.y, b.y) / 8); row <= Math.max(a.y, b.y) / 8; row++) {
        const walls = buckets.get(col + 32 * row)
        if (walls?.some(([x, y, u, v]) => crosses(a, b, { x, y }, { x: u, y: v }))) {
          edges.set(key, false)
          return false
        }
      }
    }
    edges.set(key, true)
    return true
  }
  function aim(a: Point, b: Point) {
    const i = cell(a),
      j = cell(b),
      start = center(i),
      end = center(j)
    let sight = line(start, end),
      cover = g.cover.includes(j)
    for (const k of [...g.blocked, ...g.cover]) {
      if (k === i || k === j) continue
      const { x, y } = center(k)
      if (
        crosses(start, end, { x: x - 0.49, y: y - 0.49 }, { x: x + 0.49, y: y + 0.49 }) ||
        crosses(start, end, { x: x - 0.49, y: y + 0.49 }, { x: x + 0.49, y: y - 0.49 })
      ) {
        if (blocked.has(k)) sight = false
        else cover = true
      }
    }
    return {
      sight,
      cover,
      distance:
        Math.max(
          Math.abs((i % cols) - (j % cols)),
          Math.abs(Math.floor(i / cols) - Math.floor(j / cols))
        ) * g.scale,
    }
  }
  function routes(me: Point, units: LiveBoard['units'], budget: number) {
    const occupied = new Set(units.filter((u) => !u.mine).map(cell))
    const src = cell(me),
      cost = new Map([[src, 0]]),
      prev = new Map<number, number>()
    const levels: number[][] = [[src]]
    for (let n = 0; n < levels.length && n * g.scale <= budget + 1e-7; n++) {
      const layer = levels[n] ?? []
      for (const i of layer.sort((a, b) => a - b)) {
        if (cost.get(i) !== n) continue
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++) {
            const x = (i % cols) + dx,
              y = Math.floor(i / cols) + dy
            if (x < 0 || x >= cols || y < 0 || y >= rows) continue
            const j = i + dx + dy * cols,
              next = n + (rough.has(j) ? 2 : 1)
            if (
              next * g.scale > budget + 1e-7 ||
              next >= (cost.get(j) ?? Infinity) ||
              occupied.has(j)
            )
              continue
            if (dx && dy && ![i + dx, i + dy * cols].every((k) => clear(i, k) && clear(k, j)))
              continue
            if (!clear(i, j)) continue
            cost.set(j, next)
            prev.set(j, i)
            ;(levels[next] ??= []).push(j)
          }
      }
    }
    cost.delete(src)
    return {
      cells: [...cost.keys()],
      to(p: Point) {
        let i = cell(p)
        const value = cost.get(i)
        if (!value) return
        const path: Point[] = []
        while (i !== src) {
          path.push(position(i))
          i = prev.get(i)!
        }
        return { cost: value * g.scale, path: path.reverse() }
      },
    }
  }
  return {
    cell,
    center,
    position,
    aim,
    cols,
    rows,
    routes,
    viewBox: [g.ox, g.oy, g.w, g.h].join(' '),
  }
}
