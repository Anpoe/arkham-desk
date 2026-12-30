export const effects = [
  'blinded',
  'charmed',
  'deafened',
  'exhaustion',
  'frightened',
  'grappled',
  'incapacitated',
  'invisible',
  'paralyzed',
  'petrified',
  'poisoned',
  'prone',
  'restrained',
  'stunned',
  'unconscious',
]

import type { Combatant } from './types'
import type { TFunction } from 'i18next'
// Keep legacy comma-separated presets readable. Timers and custom names share
// the existing 350-character conditions field. Elapsed survives expiry for rewind.
type Effect = [key: string, duration: number, elapsed: number]
export function readEffects(raw = ''): Effect[] {
  if (raw.startsWith('[')) {
    try {
      const rows: unknown = JSON.parse(raw)
      if (
        Array.isArray(rows) &&
        rows.every(
          (r) =>
            Array.isArray(r) &&
            typeof r[0] === 'string' &&
            Number.isInteger(r[1]) &&
            Number.isInteger(r[2])
        )
      )
        return rows
    } catch {
      /* preserve old free text */
    }
  }
  return raw
    .split(',')
    .filter(Boolean)
    .map((k) => [k, 0, 0])
}
export function activeEffects(raw?: string) {
  return readEffects(raw).filter(([, n, i]) => !n || i < n)
}
export function effectName(k: string, t: TFunction) {
  return effects.includes(k) ? t('desk.fx.' + k) : k.replace(/^@/, '')
}
export function pack(rows: Effect[]) {
  return rows.every(([k, n]) => !n && effects.includes(k))
    ? rows.map(([k]) => k).join(',')
    : JSON.stringify(rows)
}
export function tick(entry: Combatant, delta: number) {
  const rows = readEffects(entry.conditions)
  if (!rows.some(([, n]) => n)) return entry
  return {
    ...entry,
    conditions: pack(
      rows.map(([k, n, i]) => [k, n, n ? Math.min(9999, Math.max(0, i + delta)) : 0])
    ),
  }
}
