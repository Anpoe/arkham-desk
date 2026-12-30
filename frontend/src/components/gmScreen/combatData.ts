import type { Combatant } from './types'
import { parseMonster } from '../../views/table/monsterStats'
import { standard } from '../../views/table/npc'
import type { Entry, Module } from '../../views/table/store'
import { rollResult } from '../../views/table/playHelpers'

// Numerical defaults for identified 2014 templates only. SRD 5.1 pp. 366,368,401–402.
// https://media.wizards.com/2023/downloads/dnd/SRD_CC_v5.1.pdf (Wizards of the Coast, CC BY 4.0).
const profiles: Record<string, [number, number, number, number]> = {
  scout: [16, 13, 2, 30],
  spy: [27, 12, 2, 30],
  'awakened shrub': [10, 9, -1, 20],
  'awakened tree': [59, 13, -2, 20],
  boar: [11, 11, 0, 40],
}
const aliases: Record<string, string> = {
  斥候: 'scout',
  间谍: 'spy',
  密探: 'spy',
  活化灌木: 'awakened shrub',
  启蒙灌木: 'awakened shrub',
  活化树木: 'awakened tree',
  野猪: 'boar',
}
export type Fighter = Pick<
  Combatant,
  'name' | 'hp' | 'temp_hp' | 'ac' | 'modifier' | 'speed' | 'max_hp' | 'reference' | 'origin'
>
export function numberFrom(...values: unknown[]) {
  for (const v of values) {
    const n =
      typeof v === 'number'
        ? v
        : typeof v === 'string' && /^[+-]?\d+$/.test(v.trim())
          ? Number(v)
          : NaN
    if (Number.isSafeInteger(n) && Math.abs(n) <= 9999) return n
  }
}
function bonus(dex?: number) {
  return dex == null ? undefined : Math.floor((dex - 10) / 2)
}
export function sheetStats(r: Record<string, unknown>) {
  const hp = numberFrom(r.hp_current, r.current_hp, r.hp, r.hp_max)
  return {
    hp,
    temp_hp: numberFrom(r.hp_temp, r.temp_hp),
    max_hp: numberFrom(r.hp_max, r.max_hp),
    ac: numberFrom(r.armor_class, r.ac),
    modifier:
      numberFrom(r.initiative_bonus, r.initiative_mod, r.initiative, r.dex_mod) ??
      bonus(numberFrom(r.dexterity, r.dex)),
    speed: String(r.speed ?? r.walk_speed ?? '') || undefined,
  }
}
export function entryStats(m: Module, e: Entry) {
  const raw = standard(m, e)
  const { kv, scores } = parseMonster(raw)
  const named = e.templateName?.trim().toLowerCase() ?? ''
  const id = aliases[named] ?? named
  const base =
    m.system === 'dnd' && !/202[45]/.test((e.statSource ?? '') + raw) && Object.hasOwn(profiles, id)
      ? profiles[id]
      : undefined
  const from = (v?: string) => numberFrom(v?.match(/^[+-]?\d+/)?.[0])
  const hp = from(
    kv.get('生命值') ??
      raw.match(
        /(?:^|\n|(?:AC|护甲等级)\s*[:：]?\s*\d+[ \t]+)\s*(?:HP|Hit Points|生命值)\s*[:：]?\s*(\d+)/i
      )?.[1]
  )
  const ac = from(
    kv.get('护甲等级') ?? raw.match(/(?:^|\n)\s*(?:AC|Armor Class|护甲等级)\s*[:：]?\s*(\d+)/i)?.[1]
  )
  const dex = numberFrom(scores.敏捷, raw.match(/\bDEX\s*[:：]?\s*(\d+)/i)?.[1])
  const modifier =
    numberFrom(raw.match(/(?:^|\n)\s*(?:先攻|Initiative)\s*[:：]?\s*([+-]?\d+)/i)?.[1]) ??
    (m.system === 'dnd' ? bonus(dex) : undefined)
  const speed = kv.get('速度') ?? raw.match(/(?:^|\n)Speed\s*[:：]?\s*([^\n]+)/i)?.[1]
  const fallback = base && [hp, ac, modifier, speed].some((x) => x == null)
  return {
    hp: hp ?? base?.[0],
    max_hp: hp ?? base?.[0],
    ac: ac ?? base?.[1],
    modifier: modifier ?? base?.[2],
    speed: speed ?? (base ? base[3] + ' ft' : undefined),
    reference: [e.templateName, fallback ? 'SRD 5.1' : ''].filter(Boolean).join(' · '),
  }
}
export function uniqueFighterName(name: string, entries: Pick<Combatant, 'name'>[]) {
  const occupied = new Set(entries.map((e) => e.name))
  let candidate = name.slice(0, 120)
  let n = 1
  while (occupied.has(candidate)) candidate = name.slice(0, 110) + ' · ' + ++n
  return candidate
}
export function adjustVitals(hp: number, temp: number, max: number, delta: number) {
  if (delta >= 0) return { hp: Math.min(max || 9999, hp + delta), temp_hp: temp }
  return { hp: Math.max(0, hp + Math.min(0, delta + temp)), temp_hp: Math.max(0, temp + delta) }
}
export function rollScore(modifier: number) {
  return rollResult('1d20' + (modifier >= 0 ? '+' : '') + modifier).total
}
export function enrich(entry: Combatant, roster: Fighter[]) {
  const matches = roster.filter((r) =>
    entry.origin ? r.origin === entry.origin : r.name === entry.name && !entry.character_id
  )
  if (matches.length !== 1) return entry
  const match = matches[0]
  return {
    ...match,
    ...entry,
    temp_hp: entry.temp_hp,
    hp: entry.hp ?? match.hp,
    score: entry.score,
  }
}
