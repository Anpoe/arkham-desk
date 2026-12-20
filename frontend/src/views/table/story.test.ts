import { expect, it } from 'vitest'
import { reference, sharedUpdates, storyChoices } from './story'
import type { Module } from './store'

const first: Module = {
  id: 'a',
  title: '海港',
  storyId: 'sea',
  system: 'coc',
  entries: [
    {
      id: 'doctor',
      name: '琳',
      kind: '人物',
      text: '医生',
      page: 5,
      links: [{ to: 'clinic', label: '工作' }],
      facts: [{ label: '地点', text: '诊所', related: ['clinic'] }],
    },
  ],
}
const second: Module = { ...first, id: 'b', title: '孤岛', entries: [] }
const other = { ...first, id: 'c', storyId: 'forest' }

it('limits choices to the same collection, deduplicates references and keeps graph IDs local', () => {
  const choices = storyChoices(second, [first, other])
  expect(choices).toHaveLength(1)
  const item = reference(choices[0], 'local')
  expect(item.links).toBeUndefined()
  expect(item.page).toBeUndefined()
  expect(item.facts?.[0].related).toBeUndefined()
  const member = { ...second, entries: [item] }
  expect(storyChoices(member, [first])).toEqual([])
  expect(storyChoices(first, [member])).toEqual([])
})

it('syncs in both directions while preserving local edges, excluding removed modules and deletions', () => {
  const item = reference(storyChoices(second, [first])[0], 'local')
  const member = { ...second, entries: [item] }
  const edited = { ...member, entries: [{ ...item, name: '林医生' }] }
  const [source] = sharedUpdates([first, member], edited)
  expect(source.entries[0]).toEqual({ ...first.entries[0], name: '林医生' })
  expect(sharedUpdates([source, edited], first)).toEqual([member])
  expect(sharedUpdates([first, { ...member, storyId: undefined }], source)).toEqual([])
  expect(sharedUpdates([first, member], second)).toEqual([])
})
