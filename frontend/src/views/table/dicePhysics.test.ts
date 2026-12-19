import { expect, it } from 'vitest'
import { simulate, rate } from './dicePhysics'
import { model, bakedIndex } from './dieModel'
it('uses convex solids and settles the recorded face toward the viewer', () => {
  const dice = [4, 6, 8, 10, 12, 20].map((sides) => ({ sides, value: 1 }))
  const { frames, landing, radius } = simulate(dice, 390, 780, false)
  expect(frames.length).toBe(1 + rate * 1.8)
  for (const [i, { top, rotation, x, y, r }] of landing.entries()) {
    const faces = model(dice[i].sides)
    expect(faces).toHaveLength(dice[i].sides)
    expect(faces[top].normal.clone().applyQuaternion(rotation).z).toBeGreaterThan(0.8)
    expect((Math.abs(x) + r) * radius).toBeLessThan(195)
    expect((Math.abs(y) + r) * radius).toBeLessThan(390)
  }
})
it('omits rolling frames with reduced motion', () => {
  expect(simulate([{ sides: 20, value: 20 }], 320, 660, true).frames).toHaveLength(1)
})

it('maps every fallback result to its own rendered face including percentile zeroes', () => {
  const sides = [4, 6, 8, 10, 12, 20]
  const slots = sides.flatMap((n) =>
    Array.from({ length: n }, (_, i) => bakedIndex({ sides: n, value: i + 1 }, false))
  )
  for (let i = 0; i < 10; i++)
    slots.push(bakedIndex({ sides: 10, tens: true, value: i * 10 }, false))
  for (let i = 0; i < 10; i++) slots.push(bakedIndex({ sides: 10, unit: true, value: i }, false))
  for (const n of sides) slots.push(bakedIndex({ sides: n, value: n }, true))
  expect(slots).toEqual(Array.from({ length: 86 }, (_, i) => i))
})
