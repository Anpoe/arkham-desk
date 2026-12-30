import { it, expect } from 'vitest'
import { enclosed, shiftUnits } from './deploymentGeometry'
import type { Deployment } from './scenePlans'

const units: Deployment[] = [
  { side: '敌方', x: 20, y: 90, hidden: true },
  { side: '队友', x: 40, y: 60 },
  { side: '玩家', x: 80, y: 50 },
]
it('includes boundaries and works when drawing a selection backwards', () => {
  expect(enclosed(units, [40, 90], [20, 60])).toEqual([0, 1])
  expect(enclosed(units, [45, 60], [65, 90])).toEqual([])
})
it('clamps the entire formation once, preserving relative positions and hidden state', () => {
  const next = shiftUnits(units, [0, 1], -42, 70)
  expect(next[0]).toEqual({ ...units[0], x: 0, y: 100 })
  expect(next[1]).toEqual({ ...units[1], x: 20, y: 70 })
  expect(next[2]).toBe(units[2])
  expect(units[0].x).toBe(20)
})
