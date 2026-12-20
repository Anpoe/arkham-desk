import type { Entry, Module } from './store'

export type Story = { id: string; name: string }
export type Choice = { key: string; title: string; entry: Entry }

export function storyKey(m: Module, entry: Entry) {
  return entry.storyKey ?? JSON.stringify([m.id, entry.id])
}

export function storyChoices(m: Module, members: Module[]) {
  const seen = new Set(m.entries.map((e) => storyKey(m, e)))
  const choices: Choice[] = []
  for (const source of members) {
    if (!m.storyId || source.storyId !== m.storyId || source.id === m.id) continue
    for (const entry of source.entries) {
      const key = storyKey(source, entry)
      if (seen.has(key)) continue
      seen.add(key)
      choices.push({
        key,
        entry,
        title: source.title.trim() || '未命名模组',
      })
    }
  }
  return choices
}

// Graph edges, source pages, reveal state and layout belong to the individual adventure.
function content(e: Entry) {
  const { kind, name, text, tags, identity, appearance, goal, facts, disclosure } = e
  return {
    kind,
    name,
    text,
    tags,
    identity,
    appearance,
    goal,
    disclosure,
    facts: facts?.map(({ label, text }) => ({ label, text })),
  }
}

export function reference(choice: Choice, id: string): Entry {
  return { ...content(choice.entry), id, storyKey: choice.key, secret: true }
}

export function sharedUpdates(modules: Module[], next: Module): Module[] {
  if (!next.storyId) return []
  const before = modules.find((m) => m.id === next.id)
  const previous = new Map(before?.entries.map((e) => [e.id, e]))
  const changes = new Map<string, ReturnType<typeof content>>()
  for (const e of next.entries) {
    const old = previous.get(e.id)
    if (old && old !== e && JSON.stringify(content(old)) !== JSON.stringify(content(e)))
      changes.set(storyKey(next, e), content(e))
  }
  if (!changes.size) return []
  const updates: Module[] = []
  for (const peer of modules) {
    if (peer.id === next.id || peer.storyId !== next.storyId) continue
    let changed = false
    const entries = peer.entries.map((e) => {
      const patch = changes.get(storyKey(peer, e))
      if (!patch) return e
      changed = true
      // Keep local citations and related IDs only for matching facts.
      const facts = patch.facts?.map((fact, index) => {
        const prior = e.facts?.[index]
        return prior?.label === fact.label && prior.text === fact.text ? prior : fact
      })
      return { ...e, ...patch, facts }
    })
    if (changed) updates.push({ ...peer, entries })
  }
  return updates
}
