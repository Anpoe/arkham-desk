import { expect, it } from 'vitest'
import { launchChoices, playLaunch } from './playLaunch'
import type { Module, Session } from './store'

const m = { id: 'a', title: '雾港' } as Module
const s = { id: '1', title: 'A&B', moduleId: 'a' } as Session
const other = { ...s, id: '2', title: '钟楼' }

it('opens an exact save, or selects the module when branches need a choice', () => {
  expect(playLaunch('#resume=A%26B', [m], [s, other])?.get('session')).toBe('1')
  expect(playLaunch('#resume=雾港', [m], [s, other])).toBeUndefined()
  expect(launchChoices('#resume=雾港', [m], [s, other])?.candidates).toHaveLength(2)
  expect(playLaunch('#new=雾港', [m], [s])?.toString()).toBe('module=a&new=1')
})

it('never guesses a target across modules or accepts parameters from a title', () => {
  const twin = { ...m, id: 'b' }
  expect(playLaunch('#resume=雾港', [m, twin], [s, { ...other, moduleId: 'b' }])).toBeUndefined()
  expect(launchChoices('#new=雾港', [m, twin], [])?.candidates).toHaveLength(2)
  expect(launchChoices('#resume=unknown', [m], [s])?.candidates).toHaveLength(0)
  for (const hash of ['#resume=unknown', '#new=%ff', '#new=雾港&session=1']) {
    expect(playLaunch(hash, [m], [s])).toBeUndefined()
  }
})
