import { expect, it } from 'vitest'
import { throwDice } from './tableDice'
function sequence(...values: number[]) {
  return () => values.shift()!
}
it('combines mixed dice and modifiers', () => {
  expect(throwDice([6, 6, 4], '自由投掷', 0, -2, 0, 1, sequence(0, 5, 2)).text).toContain('= 8')
})
it('shares the units die and treats 00 + 0 as 100', () => {
  const r = throwDice([], '技能检定', 50, 0, 1, 2, sequence(0, 0, 2))
  expect(r.dice.map((d) => d.value)).toEqual([0, 20, 0])
  expect(r.text).toContain('100 / 20 → 20')
  expect(r.text).toContain('困难成功')
  expect(throwDice([], '技能检定', 50, 0, -1, 1, sequence(0, 0, 2)).text).toContain('大失败')
})
it('checks fumble boundaries and difficulty', () => {
  for (const [skill, result] of [
    [49, '大失败'],
    [50, '失败'],
  ] as const)
    expect(
      throwDice([], '技能检定', skill, 0, 0, 1, sequence(6, 9)).text.endsWith('· ' + result)
    ).toBe(true)
  expect(throwDice([], '技能检定', 50, 0, 0, 5, sequence(1, 1)).text).toContain('未通过')
})
it('restricts automatic hits and misses to attack rolls', () => {
  expect(throwDice([], '攻击', 30, 0, 1, 1, sequence(0, 19)).text).toContain('重击')
  expect(throwDice([], '攻击', 10, 20, -1, 1, sequence(0, 19)).text).toContain('自动未命中')
  expect(throwDice([], '属性检定', 30, 0, 0, 1, sequence(19)).text).toContain('失败')
  expect(throwDice([], '豁免', 11, 10, 0, 1, sequence(0)).text).toContain('成功')
})
