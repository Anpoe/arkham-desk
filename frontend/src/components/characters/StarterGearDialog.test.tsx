import { expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import StarterGearDialog from './StarterGearDialog'
import { plans, pools, gearPatch, planFor } from './starterGearPlan'
const klass = { _ref: '5et-cn-e649a906cffd582f87158fe5' }
const background = { _ref: '5et-cn-ec6db9e36a670b40a28d5dc9' }
it('requires each choice and includes fixed gear', () => {
  const confirm = vi.fn()
  render(<StarterGearDialog plan={plans[klass._ref]} close={() => {}} confirm={confirm} />)
  const take = screen.getByRole('button', { name: '领取初始装备' })
  expect(take).toBeDisabled()
  const radios = screen.getAllByRole('radio')
  for (const i of [1, 2, 4]) fireEvent.click(radios[i])
  expect(take).toBeDisabled()
  const pool = screen.getByRole('combobox')
  fireEvent.change(pool, { target: { value: pools.weaponSimple[0] } })
  fireEvent.click(take)
  expect(confirm.mock.calls[0][0]).toContainEqual({ name: '匕首', qty: 2 })
  expect(confirm.mock.calls[0][0]).toContainEqual({ name: pools.weaponSimple[0] })
})
it('adds background money once, preserving inventory and other coins', () => {
  const data = { klass, background, gp: 975, sp: 3, equipment: [{ _inline: true, name: 'test' }] }
  const items = plans[background._ref].groups.flatMap((group) => group[0])
  const updated = { ...data, ...gearPatch(data, 'background', items) }
  expect(updated.gp).toBe(990)
  expect(updated.sp).toBe(3)
  expect(updated.equipment[0]).toEqual(data.equipment[0])
  expect(planFor(updated, 'background')).toBeUndefined()
  expect(planFor(updated, 'klass')).toBeDefined()
  expect(gearPatch(updated, 'background', items)).toEqual({})
})
it('merges repeated catalog items without losing equipped status', () => {
  const item = { name: '匕首' }
  const first = gearPatch({ klass }, 'klass', [item]).equipment as { _ref: string }[]
  const result = gearPatch(
    { klass, equipment: [{ ...first[0], _per: { qty: 3, equipped: true } }] },
    'klass',
    [item, item]
  )
  expect(result.equipment).toEqual([{ _ref: first[0]._ref, _per: { qty: 5, equipped: true } }])
})
it('all presets provide usable options', () => {
  for (const plan of Object.values(plans)) {
    expect(plan.groups.length).toBeGreaterThan(0)
    for (const group of plan.groups)
      for (const option of group) {
        expect(option.length).toBeGreaterThan(0)
        for (const item of option) {
          if (item.pool) expect(pools[item.pool].length).toBeGreaterThan(0)
          else expect(item.name || item.cp).toBeTruthy()
        }
      }
  }
})
