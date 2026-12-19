import { it, expect } from 'vitest'
import { linkScope, relatedTerms, termLabel } from './termMatching'
import type { Term } from './DetailText'

const scope = linkScope(
  {},
  {
    klass: { _ref: 'c' },
    race: { _ref: 'r' },
    _entries: { c: { name: '术士' }, r: { name: '精灵' } },
    level: 5,
  }
)
const terms: Term[] = [
  ['光亮术', 'rule', '1'],
  ['光亮术', 'spell', '2', { legacy: true }],
  ['光亮术', 'spell', '3', { book: 'XPHB' }],
]
const names = new Map([['光亮术', terms]])
it('uses context and edition, allowing explicit references to override both', () => {
  expect(relatedTerms(names, '光亮术', scope, '施展', '')).toEqual([terms[2]])
  expect(relatedTerms(names, '微光', scope, '', '', [['spell', '光亮术', 'XPHB']])).toEqual([
    terms[2],
  ])
  expect(relatedTerms(names, '光亮术', scope, '施展', '', [['rule', '光亮术', '']])).toEqual([
    terms[0],
  ])
})
it('rejects unrelated features and traits and keeps equivalent text once', () => {
  const group: Term[] = [
    ['特质', 'trait', '1', { race: '矮人' }],
    ['特质', 'feature', '2', { klass: '法师' }],
    ['特质', 'trait', '3', { race: '精灵', equivalent: 'same' }],
    ['特质', 'trait', '4', { race: '精灵', equivalent: 'same' }],
  ]
  expect(relatedTerms(new Map([['特质', group]]), '特质', scope, '', '')).toEqual([group[2]])
  expect(termLabel(group[2])).toBe('精灵')
})
it('prefers source subclass and nearest available level', () => {
  const group: Term[] = [
    ['能力', 'feature', 'a', { klass: '术士', subclass: '狂野魔法', level: 4 }],
    ['能力', 'feature', 'b', { klass: '术士', subclass: '龙族血脉', level: 4 }],
  ]
  const current = linkScope({ class: '术士', _subclass: '狂野魔法', level: 6 }, null)
  expect(relatedTerms(new Map([['能力', group]]), '能力', current, '', '')).toEqual([group[0]])
  expect(termLabel(group[0])).toBe('术士 · 狂野魔法 · 4级')
})

it('does not link generic words without an explicit reference', () => {
  const entries: Term[] = [['目标', 'rule', 'a']]
  expect(relatedTerms(new Map([['目标', entries]]), '目标', scope, '', '')).toEqual([])
})
