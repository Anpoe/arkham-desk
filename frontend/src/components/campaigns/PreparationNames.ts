import type { View } from './PreparationActions'

type Named = { id: string; label: string; kind: string; parent: string | null }
type Candidate = View['candidates'][number]
export const sourceId = (c: Candidate) => c.source.entry_id + ' / ' + c.source.module_id
export const sameName = (a: string, b: string) =>
  a.normalize('NFKC').trim().toUpperCase() === b.normalize('NFKC').trim().toUpperCase()

// Compare siblings, not list positions. Extend the marker only for colliding IDs.
export function names(objects: Named[]) {
  const byId = new Map(objects.map((o) => [o.id, o]))
  const peers = new Map<string, string[]>()
  const group = (x: Named) =>
    JSON.stringify([x.kind, x.parent, x.label.normalize('NFKC').trim().toUpperCase()])
  for (const o of objects) {
    const k = group(o)
    if (!peers.has(k)) peers.set(k, [])
    peers.get(k)!.push(o.id)
  }
  function part(o: Named) {
    const ids = peers.get(group(o))!
    if (ids.length < 2) return o.label
    let size = 5
    while (
      size < o.id.length &&
      ids.some((id) => id !== o.id && id.slice(0, size) === o.id.slice(0, size))
    )
      size++
    return o.label + ' · #' + o.id.slice(0, size)
  }
  return (id?: string | null) => {
    const o = id && byId.get(id)
    if (!o) return ''
    const parent = o.parent && byId.get(o.parent)
    return parent ? part(parent) + ' / ' + part(o) : part(o)
  }
}
export function sourceNames(rows: Candidate[]) {
  const label = names(
    rows.map((c) => ({
      kind: c.kind,
      id: sourceId(c),
      parent: null,
      label: [c.module_title, c.label, c.identity].filter(Boolean).join(' / '),
    }))
  )
  return (c: Candidate) => label(sourceId(c))
}
