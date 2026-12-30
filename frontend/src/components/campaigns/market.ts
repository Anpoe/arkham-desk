import type { Entry } from '../../views/table/store'
import type { Change, Subject } from './fieldState'
import { remaining } from './fieldState'
import type { Scene } from './stageModel'
export type Vendor = { key: string; name: string; caption?: string; listed?: boolean }
export type Offer = {
  id: string
  name: string
  price: number | null
  currency: string
  stock: number
  key?: string
  source?: string
}
export function getMerchants(
  people: (Subject & { entry: Entry })[],
  current: Map<string, Change>,
  scene?: Scene
) {
  const vendors: Vendor[] = []
  const all = scene?.module?.entries ?? []
  for (const s of people) {
    const e = s.entry
    const listed =
      /商人|商贩|商店|店主|摊主|交易|merchant|trader|shopkeeper/i.test(
        [e.identity, ...(e.tags ?? [])].join(' ')
      ) || goodsFor(e, all).length > 0
    vendors.push({ key: s.key, name: s.name, caption: e.identity || e.templateName, listed })
  }
  for (const c of current.values()) {
    const sale = c.sale
    if (!sale) continue
    const match = vendors.find((v) => v.key === sale.vendor)
    if (match) match.listed = true
    else if (
      sale.vendor?.startsWith('local:') &&
      c.scene_key === (scene?.key ?? 'free') &&
      !vendors.some((v) => v.key === sale.vendor)
    )
      vendors.push({ key: sale.vendor, name: sale.seller, listed: true })
  }
  return vendors
}
export function startMerchant(vendors: Vendor[]) {
  const listed = vendors.filter((v) => v.listed)
  return listed.length === 1 ? listed[0] : vendors.length === 1 ? vendors[0] : undefined
}
export function goodsFor(e: Entry, all: Entry[]) {
  return all.filter(
    (i) =>
      ['宝藏与物品', '物品', '道具'].includes(i.kind) &&
      (e.links?.some(
        (l) => l.to === i.id && /^(出售|售卖|贩卖|在售|商品|sells)$/i.test(l.label.trim())
      ) ||
        i.links?.some((l) => l.to === e.id && /^(卖家|商人|出售者|sold by)$/i.test(l.label.trim())))
  )
}
export function parseCost(value: unknown) {
  const m =
    typeof value === 'string'
      ? value
          .trim()
          .replace(/(?<=\d),(?=\d{3})/g, '')
          .match(/^(\d+(?:\.\d{1,2})?)\s*(金币|银币|铜币|铂金币|银金币|gp|sp|cp|pp|ep)$/i)
      : null
  if (!m) return null
  const price = Math.round(Number(m[1]) * 100)
  return price <= 99999999 ? { price, currency: m[2] } : null
}
export function shelfFor(vendor: Vendor, defaults: Offer[], current: Map<string, Change>) {
  const rows = new Map<string, Offer>()
  for (const o of defaults) rows.set(o.id, o)
  for (const c of current.values()) {
    const v = c.sale
    if (!v || (v.vendor ?? 'legacy:' + c.key) !== vendor.key) continue
    const id = v.product ?? c.key
    rows.set(id, {
      id,
      name: c.name,
      price: v.price,
      currency: v.currency,
      stock: remaining(v),
      key: c.key,
      source: rows.get(id)?.source,
    })
  }
  return [...rows.values()]
}
// Starter assortment only. Resolve names and prices through the installed catalogue.
export const starterIds = [
  '5et-cn-7e20a04652f109dcedc90171',
  '5et-cn-ff1b2147b149a6ae444168bb',
  '5et-cn-e3810e27883e330a4badc876',
  '5et-cn-d898e95118ac83da5e2a06f7',
]
export function catalogOffer(ref: string, name: string, cost: unknown, coin: string): Offer {
  return { id: 'catalog:' + ref, name, price: null, currency: coin, stock: 1, ...parseCost(cost) }
}
