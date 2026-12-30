import { describe, it, expect } from 'vitest'
import {
  getMerchants,
  startMerchant,
  goodsFor,
  shelfFor,
  catalogOffer,
  parseCost,
  type Vendor,
} from './market'
import { readChanges, type Change } from './fieldState'
import type { Host } from './stageModel'
import type { Entry } from '../../views/table/store'
function change(v: string, sold = 1): Change {
  return {
    version: 1,
    key: JSON.stringify([v, 'catalog:rope']),
    name: 'Rope',
    result: 'sale',
    detail: '',
    category: 'sale',
    scene_key: 'one',
    scene_name: 'Hall',
    sale: {
      seller: 'Alex',
      vendor: v,
      product: 'catalog:rope',
      buyer: 'Sam',
      price: 200,
      stock: 1,
      currency: 'gp',
      sold,
    },
  }
}
const first: Vendor = { key: 'first', name: 'Alex' },
  second: Vendor = { key: 'second', name: 'Alex' }
const defaults = [catalogOffer('rope', 'Rope', '2 gp', 'gp')]
describe('merchant shelves', () => {
  it('goes straight to the only merchant and asks when several are eligible', () => {
    expect(startMerchant([first])).toEqual(first)
    expect(startMerchant([first, second])).toBeUndefined()
    expect(startMerchant([first, { ...second, listed: true }])?.key).toBe('second')
    expect(
      startMerchant([
        { ...first, listed: true },
        { ...second, listed: true },
      ])
    ).toBeUndefined()
  })
  it('does not confuse the two merchants after moving to another scene or changing a name', () => {
    const sale = change('first')
    const current = new Map([[sale.key, sale]])
    expect(shelfFor({ ...first, name: 'renamed' }, defaults, current)[0].stock).toBe(0)
    expect(shelfFor(second, defaults, current)[0].stock).toBe(1)
    const people = [first, second].map((v) => ({
      ...v,
      category: 'person' as const,
      entry: { name: v.name, kind: '人物', id: v.key, text: '' },
    }))
    expect(startMerchant(getMerchants(people, current))?.key).toBe('first')
  })
  it('restores exactly the earlier stock when the last sale is undone', () => {
    const sold = change('first')
    const history = [
      { id: '1', change: sold },
      { id: '2', change: { ...sold, category: 'undo', undo: '1' } },
    ] as Host['records']
    expect(shelfFor(first, defaults, readChanges(history).current)[0].stock).toBe(1)
  })
  it('keeps prices in minor units and does not invent a price', () => {
    expect(parseCost('0.05 金币')?.price).toBe(5)
    expect(parseCost('1,000 gp')?.price).toBe(100000)
    expect(parseCost('rare')).toBeNull()
  })
  it('excludes quest rewards and gifts from prepared goods', () => {
    const e: Entry = {
      id: 'n',
      name: 'A',
      kind: '人物',
      text: '',
      links: [
        { to: 'a', label: '奖励' },
        { to: 'b', label: '出售' },
      ],
    }
    expect(
      goodsFor(
        e,
        ['a', 'b'].map((id) => ({ id, name: id, kind: '宝藏与物品', text: '' }))
      ).map((i) => i.id)
    ).toEqual(['b'])
  })
})
