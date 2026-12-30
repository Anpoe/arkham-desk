import { describe, expect, it } from 'vitest'
import {
  TableDrafts,
  validSnapshot,
  submission,
  previewChanges,
  matchesTarget,
  type Draft,
  type Change,
  type Snapshot,
} from './tableDraft'

const snapshot: Snapshot = {
  revision: 4,
  modules: [],
  sessions: [],
  settings: {},
  actor: 'one',
  generation: 'A',
  receipt_version: 1,
}
const edit = { kind: 'modules', id: 'harbor', value: null } as const
const draft: Draft = {
  actor: 'one',
  generation: 'A',
  revision: 4,
  changes: [edit],
  originals: [edit],
  conflict: true,
  updated: 0,
}

describe('table recovery', () => {
  it('keeps an unconfirmed reply in recovery without displaying or sending the local flag', () => {
    const reply: Change = {
      kind: 'sessions',
      id: 's',
      confirmedOnly: true,
      value: {
        id: 's',
        moduleId: 'm',
        title: '钟楼',
        mode: 'solo',
        state: { actors: [], scene: '钟楼', time: '', known: [], goals: [] },
        turns: [{ role: 'assistant', text: '门开了。' }],
      },
    }
    const owner = new TableDrafts('one', 'A')
    owner.write({ ...draft, changes: [reply] })
    const recovered = owner.select(owner.preferred()!).changes
    expect(previewChanges(snapshot, recovered).sessions).toHaveLength(0)
    expect(submission(snapshot, 'one', recovered[0])).not.toHaveProperty('confirmedOnly')
    expect(recovered[0].confirmedOnly).toBe(true)
    owner.write({ ...draft, changes: [] })
  })
  it('isolates accounts and restored libraries', () => {
    const owner = new TableDrafts('one', 'A')
    expect(owner.write(draft)).toBe(true)
    const key = owner.preferred()!
    expect(new TableDrafts('other', 'A').list()).toEqual([])
    expect(new TableDrafts('one', 'B').list()).toEqual([])
    expect(() => new TableDrafts('other', 'A').select(key)).toThrow()
    expect(owner.select(key)).toEqual(draft)
    expect(owner.write({ ...draft, changes: [] })).toBe(true)
  })
  it('does not clear another window’s latest draft when a stale tab finishes', () => {
    const a = new TableDrafts('one', 'A'),
      b = new TableDrafts('one', 'A')
    a.write(draft)
    b.select(a.preferred()!)
    a.write({ ...draft, updated: 55 })
    b.write({ ...draft, changes: [] })
    expect(a.list().map((d) => d.data.updated)).toEqual([55])
    a.write({ ...draft, changes: [] })
  })
  it('only uses the receipt protocol advertised by the authenticated snapshot', () => {
    expect(validSnapshot(snapshot, 'other')).toBe(false)
    expect(validSnapshot({ ...snapshot, generation: undefined }, 'one')).toBe(false)
    expect(submission({ ...snapshot, receipt_version: undefined }, 'one', edit)).toEqual({
      ...edit,
      revision: 4,
    })
    const body = submission(snapshot, 'one', edit)
    expect(body.request_id).toBeTruthy()
    expect(body.request_id).not.toBe(submission(snapshot, 'one', edit).request_id)
    expect(matchesTarget(snapshot, body)).toBe(true)
    expect(matchesTarget(snapshot, { ...body, value: {} })).toBe(false)
  })
})

it('detaches only members of the removed collection when replaying a draft', () => {
  const item = { id: 'm', storyId: 's', title: '海湾', system: 'dnd' as const, entries: [] }
  const before = {
    ...snapshot,
    settings: { stories: [{ id: 's', name: '第一卷' }] },
    modules: [item],
  }
  const body = submission(before, 'one', {
    kind: 'settings',
    id: 'preferences',
    value: { stories: [] },
    removeStory: 's',
  })
  expect(matchesTarget(before, body)).toBe(false)
  const after = previewChanges(before, [body])
  expect(after.modules).toEqual([{ ...item, storyId: undefined }])
  expect(matchesTarget(after, body)).toBe(true)
})
