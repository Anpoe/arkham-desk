import type { Deployment } from './scenePlans'

export function shiftUnits(units: Deployment[], group: number[], dx: number, dy: number) {
  const chosen = new Set(group)
  for (const i of chosen) {
    const u = units[i]
    if (!u) continue
    dx = Math.min(100 - u.x, Math.max(-u.x, dx))
    dy = Math.min(100 - u.y, Math.max(-u.y, dy))
  }
  return units.map((u, i) =>
    chosen.has(i)
      ? { ...u, x: Math.round((u.x + dx) * 10) / 10, y: Math.round((u.y + dy) * 10) / 10 }
      : u
  )
}

export function enclosed(units: Deployment[], a: number[], b: number[]) {
  return units.flatMap(({ x, y }, i) =>
    x >= Math.min(a[0], b[0]) &&
    x <= Math.max(a[0], b[0]) &&
    y >= Math.min(a[1], b[1]) &&
    y <= Math.max(a[1], b[1])
      ? [i]
      : []
  )
}
