import type { Library, Module, Session, Settings } from './store'
import type { Attachment } from './moduleResources'

export type Change = {
  confirmedOnly?: true
  chapters?: Module[]
  removeStory?: string
  cleanup?: boolean
  kind: 'modules' | 'sessions' | 'settings'
  id: string
  value: Module | Session | Settings | null
}
export type Snapshot = Library & { actor?: string; generation?: string; receipt_version?: number }
export type Submission = Change & {
  revision: number
  actor?: string
  generation?: string
  request_id?: string
}
export type Receipt = { revision: number; art?: Record<string, Attachment>; request_id?: string }
export type Draft = {
  actor: string
  generation?: string
  revision: number
  changes: Change[]
  originals: Change[]
  request?: Submission
  conflict: boolean
  updated: number
}
export function validSnapshot(s: Snapshot, actor: string) {
  return (
    !!s &&
    Array.isArray(s.modules) &&
    Array.isArray(s.sessions) &&
    !!s.settings &&
    Number.isSafeInteger(s.revision) &&
    (s.actor === undefined || s.actor === actor) &&
    (!s.receipt_version || !!(s.actor === actor && s.generation))
  )
}
export function applyChange(prev: Snapshot, c: Change): Snapshot {
  if (c.kind === 'settings')
    return {
      ...prev,
      settings: c.value as Settings,
      modules: c.removeStory
        ? prev.modules.map((m) => (m.storyId === c.removeStory ? { ...m, storyId: undefined } : m))
        : c.chapters
          ? [...c.chapters, ...prev.modules]
          : prev.modules,
    }
  const rest = prev[c.kind].filter((v) => v.id !== c.id)
  return { ...prev, [c.kind]: c.value ? [c.value, ...rest] : rest }
}
export function original(s: Snapshot, c: Change): Change {
  const { kind, id } = c
  return {
    kind,
    id,
    value: kind === 'settings' ? s.settings : (s[kind].find((item) => item.id === id) ?? null),
  }
}
export function previewChanges(snapshot: Snapshot, changes: Change[]) {
  return changes.filter((change) => !change.confirmedOnly).reduce(applyChange, snapshot)
}
export function sameTarget(a: Change, b: Change) {
  return a.kind === b.kind && a.id === b.id
}
export function requestId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 15) | 64
  b[8] = (b[8] & 63) | 128
  return Array.from(
    b,
    (v, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + v.toString(16).padStart(2, '0')
  ).join('')
}
export function matchesTarget(s: Snapshot, body: Submission) {
  if (body.kind === 'settings' && body.removeStory)
    return (
      !s.settings.stories?.some((story) => story.id === body.removeStory) &&
      !s.modules.some((m) => m.storyId === body.removeStory)
    )
  if (body.kind === 'settings')
    return (body.chapters ?? []).every((ch) => s.modules.some((m) => m.id === ch.id))
  return s[body.kind].some((v) => v.id === body.id) === !!body.value
}
export function submission(s: Snapshot, actor: string, change: Change): Submission {
  const body = { ...change, revision: s.revision }
  delete body.confirmedOnly
  return s.receipt_version === 1 && s.actor === actor && s.generation
    ? { ...body, actor, generation: s.generation, request_id: requestId() }
    : body
}

// One recovery batch per editor, never a single shared "latest draft" slot.
// The tab pointer is only a preference. The records survive closing a tab.
export class TableDrafts {
  private prefix: string
  private key = ''
  private previous: string | null = null
  constructor(actor: string, generation?: string) {
    this.prefix = 'arkham:table:draft:1:' + JSON.stringify([actor, generation ?? null]) + ':'
  }
  list() {
    const records: { key: string; data: Draft }[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(this.prefix)) continue
      const data = JSON.parse(localStorage.getItem(key) ?? 'null') as Draft
      if (
        !data ||
        !data.changes?.length ||
        !Array.isArray(data.originals) ||
        !Number.isSafeInteger(data.revision) ||
        this.prefix !==
          'arkham:table:draft:1:' + JSON.stringify([data.actor, data.generation ?? null]) + ':'
      )
        continue
      records.push({ key, data })
    }
    return records.sort((a, b) => b.data.updated - a.data.updated)
  }
  preferred() {
    try {
      return sessionStorage.getItem(this.prefix)
    } catch {
      return null
    }
  }
  select(key: string) {
    if (!key.startsWith(this.prefix)) throw Error('手稿范围不符')
    const raw = localStorage.getItem(key)
    if (!raw) throw Error('手稿已更新，请重新打开。')
    this.key = key
    this.previous = raw
    return JSON.parse(raw) as Draft
  }
  write(data: Draft) {
    try {
      // Never erase a newer edit if another tab recovered the same batch.
      if (this.key && localStorage.getItem(this.key) !== this.previous) this.key = ''
      if (!data.changes.length) {
        if (this.key) localStorage.removeItem(this.key)
        this.key = ''
        this.previous = null
        return true
      }
      if (!this.key) this.key = this.prefix + requestId()
      const raw = JSON.stringify(data)
      localStorage.setItem(this.key, raw)
      this.previous = raw
      try {
        sessionStorage.setItem(this.prefix, this.key)
      } catch {
        /* recovery list still available */
      }
      return localStorage.getItem(this.key) === raw
    } catch {
      return false
    }
  }
}
