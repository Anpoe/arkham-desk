import membership from './spellMembership.json'
import type { ContentRefValue } from './ContentBrowser'
import type { SpellPick } from './spellOptions'
const lists: Record<string, Record<string, string[]>> = membership
const classes = new Set(Object.values(lists).flatMap((index) => Object.values(index).flat()))
const schools = new Set(['变化', '咒法', '塑能', '幻术', '惑控', '死灵', '防护', '预言'])
export function matchesPick(schema: string, pick: SpellPick, id: string, spell: ContentRefValue) {
  if (!pick.ranks.includes(Number(spell.level))) return false
  const allowed = lists[schema]?.[id] || []
  return pick.hint.split(/\s*·\s*/).every(
    (part) =>
      !part ||
      part.split('、').some((value) => {
        if (classes.has(value)) return allowed.includes(value)
        if (schools.has(value)) return spell.school === value
        if (value === '仪式') return spell.ritual === true
        if (value === '法术攻击') return /法术攻击/.test(String(spell.description))
        return spell.name === value
      })
  )
}
export function pickLabel(pick: SpellPick) {
  return [pick.hint, pick.ranks.map((n) => (n === 0 ? '戏法' : n + ' 环')).join(' / ')]
    .filter(Boolean)
    .join(' · ')
}
