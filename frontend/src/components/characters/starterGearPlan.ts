import gear from './starterGear.json'
import type { ContentRefValue } from './ContentBrowser'

type Values = Record<string, unknown>
export type Source = 'klass' | 'background'
export type Item = { name?: string; label?: string; qty?: number; pool?: string; cp?: number }
export type Plan = { name: string; groups: Item[][][] }
export const plans: Record<string, Plan> = gear.plans
export const pools: Record<string, string[]> = gear.pools
const refs: Record<string, string> = gear.refs
export function planFor(data: Values, source: Source) {
  const id = (data[source] as ContentRefValue | undefined)?._ref
  return id && Object.hasOwn(plans, id) && !data['_starter_' + source] ? plans[id] : undefined
}
export function coins(cp: number) {
  return { gp: Math.floor(cp / 100), sp: Math.floor((cp % 100) / 10), cp: cp % 10 }
}
export function gearPatch(data: Values, source: Source, items: Item[]): Values {
  if (!planFor(data, source)) return {}
  const equipment: ContentRefValue[] = Array.isArray(data.equipment) ? [...data.equipment] : []
  let money = 0
  for (const item of items) {
    money += item.cp || 0
    if (!item.name) continue
    const ref = refs[item.name]
    const qty = item.qty || 1
    const index = ref ? equipment.findIndex((row) => row._ref === ref) : -1
    if (index >= 0) {
      const row = equipment[index]
      equipment[index] = { ...row, _per: { ...row._per, qty: Number(row._per?.qty ?? 1) + qty } }
    } else {
      const value = ref ? { _ref: ref } : { _inline: true, name: item.name }
      equipment.push({ ...value, _per: { qty } })
    }
  }
  const patch: Values = { ['_starter_' + source]: true }
  if (items.some((i) => i.name)) patch.equipment = equipment
  for (const [key, amount] of Object.entries(coins(money)))
    if (amount) patch[key] = Number(data[key] || 0) + amount
  return patch
}
