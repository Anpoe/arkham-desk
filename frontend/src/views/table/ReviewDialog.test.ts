import { expect, it } from 'vitest'
import { previewReview } from './ReviewDialog'
it('previews changes without overwriting manual data or duplicating links', () => {
  const link = { to: 'b', label: '任职于' }
  const original = {
    id: 'a',
    kind: '人物',
    name: '甲',
    text: '旧内容',
    secret: true,
    links: [link],
    plan: { x: 10, y: 9 },
    characterId: 'hero',
  }
  const result = previewReview(
    [original],
    [
      { id: 'a', text: '新内容', links: [link, { to: 'c', label: '调查' }] },
      { id: 'c', name: '案件', kind: '事件', text: '经过', secret: true },
    ]
  )
  expect(original.text).toEqual('旧内容')
  expect(original.links).toEqual([link])
  expect(result.entries[0]).toMatchObject({
    ...original,
    text: '新内容',
    links: [link, { to: 'c', label: '调查' }],
  })
  expect(result.summary[0].lines).toEqual([
    { label: '内容', before: '旧内容', value: '新内容' },
    { label: '关联 · 调查', value: '案件' },
  ])
  expect(result.entries[1].secret).toBe(true)
})
