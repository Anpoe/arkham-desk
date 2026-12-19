import type { ContentRefValue } from './ContentBrowser'

// Indexed by class level minus one. PHB / XPHB and TCE / EFA class tables.
const full2024 = [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22]
const half2024 = [2, 3, 4, 5, 6, 6, 7, 7, 9, 9, 10, 10, 11, 11, 12, 12, 14, 14, 15, 15]
const pact = [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15]
const third = [0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8, 9, 10, 10, 11, 11, 11, 12, 13]
const known2014: Record<string, number[]> = {
  术士: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 13, 14, 14, 15, 15, 15, 15],
  吟游诗人: [4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 15, 16, 18, 19, 19, 20, 22, 22, 22],
  游侠: [0, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11],
  魔契师: pact,
}
const prepared2024: Record<string, number[]> = {
  牧师: full2024,
  德鲁伊: full2024,
  吟游诗人: full2024,
  圣武士: half2024,
  奇械师: half2024,
  游侠: half2024,
  魔契师: pact,
  术士: [2, 4, 6, 7, ...full2024.slice(4)],
  法师: [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 18, 19, 21, 22, 23, 24, 25],
}
const starting: Record<string, number> = {
  术士: 4,
  牧师: 3,
  法师: 3,
  德鲁伊: 2,
  吟游诗人: 2,
  魔契师: 2,
}

export function spellLimits(
  schema: string,
  klass: string,
  subclass: string,
  level: number,
  modifier: number
) {
  if (
    !Number.isInteger(level) ||
    level < 1 ||
    level > 20 ||
    !['dnd-5e-2014', 'dnd-5e-2024'].includes(schema)
  )
    return
  const revised = schema === 'dnd-5e-2024'
  const trickster = klass === '游荡者' && ['诡术师', 'Arcane Trickster'].includes(subclass)
  const partial =
    trickster || (klass === '战士' && ['奥法骑士', 'Eldritch Knight'].includes(subclass))
  if (!partial && !Object.hasOwn(prepared2024, klass)) return
  const cantrips = partial
    ? level < 3
      ? 0
      : level < 10
        ? 2
        : 3
    : klass === '奇械师'
      ? level < 10
        ? 2
        : level < 14
          ? 3
          : 4
      : starting[klass]
        ? starting[klass] + Number(level >= 4) + Number(level >= 10)
        : 0
  const daily =
    ['牧师', '德鲁伊', '法师', '圣武士', '奇械师'].includes(klass) || (revised && klass === '游侠')
  const half = klass === '圣武士' || klass === '奇械师'
  const spells = partial
    ? third[level - 1]
    : revised
      ? prepared2024[klass][level - 1]
      : !daily
        ? known2014[klass][level - 1]
        : klass === '圣武士' && level === 1
          ? 0
          : Math.max(1, (half ? Math.floor(level / 2) : level) + modifier)
  return { cantrips, spells, daily, trickster, book: klass === '法师', known: !daily && !revised }
}

export function countSpells(
  rows: ContentRefValue[],
  rank: (row: ContentRefValue) => number,
  getName: (row: ContentRefValue) => string,
  classNames: string[],
  trickster = false
) {
  let cantrips = 0,
    leveled = 0,
    prepared = 0,
    extra = 0
  for (const row of rows) {
    const n = rank(row)
    const per = row._per
    const origin = String(per?.learnedFrom || '').trim()
    if (
      per?.grantedBy ||
      per?.alwaysPrepared ||
      (origin && !['职业', 'Class', ...classNames].includes(origin)) ||
      (trickster && n === 0 && ['法师之手', 'Mage Hand'].includes(getName(row)))
    ) {
      extra++
    } else if (n === 0) cantrips++
    else if (n >= 1 && n <= 9) {
      leveled++
      if (per?.prepared) prepared++
    }
  }
  return { cantrips, leveled, prepared, extra }
}

export function hasElfCantrip(schema: string, traits: unknown) {
  return (
    schema === 'dnd-5e-2014' &&
    Array.isArray(traits) &&
    traits.some((row) => (row?._ref || row?._customOf) === '5et-cn-51852e83253457fd3849f6d0')
  )
}

export function isElfSource(source: unknown) {
  return [
    '高等精灵',
    '高等',
    '精灵',
    '种族',
    '戏法',
    'High Elf',
    'High elf',
    'Elf',
    'Species',
    'Race',
    'Cantrip',
  ].includes(String(source))
}
