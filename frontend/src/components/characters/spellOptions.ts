import { createContext } from 'react'
import type { ContentRefValue } from './ContentBrowser'
import { hasElfCantrip, isElfSource } from './spellLimits'

type SpellPick = { ranks: number[]; count: number; hint: string }
type SpellOption = { key: string; name: string; paths: string[]; picks: SpellPick[] }
type Sheet = Record<string, unknown> | null
export const SpellPathChange = createContext<((paths: Record<string, string>) => void) | null>(null)

export function spellOptions(schema: string, sheet: Sheet): SpellOption[] {
  const grants = sheet?._automatic_grants as { spell_options?: SpellOption[] } | undefined
  const options = grants?.spell_options || []
  // Retain the high elf trait when a character only has the trait, without its parent.
  if (
    hasElfCantrip(schema, sheet?.racial_traits) &&
    !options.some((item) => item.name === '高等精灵')
  )
    return [
      ...options,
      {
        key: 'elf-trait',
        name: '高等精灵',
        paths: [],
        picks: [{ ranks: [0], count: 1, hint: '法师' }],
      },
    ]
  return options
}

export function sourceCounts(
  options: SpellOption[],
  rows: ContentRefValue[],
  rank: (row: ContentRefValue) => number
) {
  const used = new Set<ContentRefValue>()
  const groups = options.flatMap((option) =>
    option.picks.map((pick) => ({ option, pick, selected: 0 }))
  )
  // Allocate a matching row once, preferring the most restrictive rank range.
  for (const group of [...groups].sort((a, b) => a.pick.ranks.length - b.pick.ranks.length)) {
    for (const row of rows) {
      const per = row._per
      if (
        used.has(row) ||
        per?.grantedBy ||
        per?.alwaysPrepared ||
        !group.pick.ranks.includes(rank(row))
      )
        continue
      if (
        per?.learnedFrom === group.option.name ||
        (group.option.name === '高等精灵' && isElfSource(per?.learnedFrom))
      ) {
        group.selected++
        used.add(row)
      }
    }
  }
  return { groups, used: used.size }
}
