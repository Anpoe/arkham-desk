import { it, expect } from 'vitest'
import { translateFeature } from './moveFeature'
import { EMPTY_DOC } from './useVttDocument'
import { DEFAULT_LIGHT } from './tools'
const a = { x: 1, y: 1 },
  b = { x: 4, y: 1 }
const doc = {
  ...EMPTY_DOC,
  line_of_sight: [[a, b, { x: 4, y: 4 }, a]],
  portals: [{ bounds: [a, b], closed: true }],
  lights: [{ ...DEFAULT_LIGHT, position: b }],
}
it('keeps a closed seam connected without changing the original', () => {
  const next = translateFeature(doc, { key: 'line_of_sight', index: 0 }, 1, 2, 0)
  expect(next.line_of_sight[0]).toEqual([{ x: 2, y: 3 }, b, { x: 4, y: 4 }, { x: 2, y: 3 }])
  expect(doc.line_of_sight[0][0]).toEqual(a)
})
it('slides a door or one endpoint and rejects collapsed doors', () => {
  const target = { key: 'portals', index: 0 } as const
  expect(translateFeature(doc, target, 0, 1).portals[0].bounds).toEqual([
    { x: 1, y: 2 },
    { x: 4, y: 2 },
  ])
  expect(translateFeature(doc, target, 0, 1, 1).portals[0].bounds).toEqual([a, { x: 4, y: 2 }])
  expect(translateFeature(doc, target, 3, 0, 0)).toBe(doc)
})
it('moves the light while preserving its range and colour', () => {
  expect(translateFeature(doc, { key: 'lights', index: 0 }, 0.5, -1).lights[0]).toEqual({
    ...DEFAULT_LIGHT,
    position: { x: 4.5, y: 0 },
  })
})
