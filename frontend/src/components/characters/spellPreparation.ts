import type { ContentRefValue } from './ContentBrowser'
import { spellLimits } from './spellLimits'
import lists from './spellLists.json'

type Entry = Record<string, unknown>
export const index: Record<string, Record<string, Record<string, string[]>>> = lists
const classes: Record<string, string> = {
  fighter: '战士',
  rogue: '游荡者',
  cleric: '牧师',
  druid: '德鲁伊',
  paladin: '圣武士',
  artificer: '奇械师',
  ranger: '游侠',
  wizard: '法师',
  sorcerer: '术士',
  bard: '吟游诗人',
  warlock: '魔契师',
}

export function needsPreparation(row: ContentRefValue, entries: Entry) {
  const detail = row._ref ? (entries[row._ref] as Entry | undefined) : row
  const per = row._per
  return !(
    detail?.level === 0 ||
    detail?.level === '0' ||
    row.gearSource ||
    per?.alwaysPrepared ||
    per?.grantedBy ||
    per?.grantPick
  )
}

export function canCast(row: ContentRefValue, entries: Entry) {
  return !!row._per?.prepared || !needsPreparation(row, entries)
}

export function spellProfile(schema: string, sheet: Entry | null, entries: Entry) {
  const pick = sheet?.klass as ContentRefValue | undefined
  const profession = pick?._ref ? (entries[pick._ref] as Entry) : pick
  const name = String(profession?.name ?? '').trim()
  const klass = classes[name.toLowerCase()] ?? name
  const fullList = !!index[schema]?.[klass]
  const fallbackPrepares =
    fullList ||
    klass === '法师' ||
    (!!profession?.prepares && profession.prepares !== 'none') ||
    (!name && !pick?._ref)
  const level = Number(sheet?.level || 0)
  const sub = sheet?.subclass as ContentRefValue | undefined
  const subclass = String((sub?._ref ? (entries[sub._ref] as Entry) : sub)?.name || '')
  const modifier = Number(String(sheet?.spell_mod ?? 0).replace('−', '-')) || 0
  const limits = spellLimits(schema, klass, subclass, level, modifier)
  const prepares = limits?.daily ?? fallbackPrepares
  return {
    name,
    klass,
    fullList,
    level,
    limits,
    prepares,
    requiresPreparation: prepares && !!profession,
  }
}
