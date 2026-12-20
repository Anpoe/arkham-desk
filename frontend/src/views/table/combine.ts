import type { Entry, Module } from './store'
import { mergeFacts } from './notes'

export function combine(m: Module, entries: Entry[], moves: Map<string, string>) {
  const join = (a?: string, b?: string) => [...new Set([a, b].filter(Boolean))].join('\n')
  const dest = (id: string) => moves.get(id) ?? id
  const result = new Map(entries.map((e) => [e.id, e]))
  for (const [id, to] of moves) {
    const a = result.get(to),
      b = result.get(id)
    if (
      !a ||
      !b ||
      moves.has(to) ||
      a.kind !== b.kind ||
      !!a.secret !== !!b.secret ||
      a.bookId !== b.bookId ||
      a.storyKey ||
      b.storyKey ||
      a.when !== b.when ||
      a.order !== b.order ||
      (a.characterId && b.characterId && a.characterId !== b.characterId) ||
      (a.templateName && b.templateName && a.templateName !== b.templateName)
    )
      throw Error('关联、分类、权限或来源冲突，请取消相关合并')
    const merged = {
      ...a,
      text: join(a.text, b.text),
      numbers: join(a.numbers, b.numbers),
      templateName: a.templateName || b.templateName,
      characterId: a.characterId || b.characterId,
      useCard: a.characterId ? a.useCard : b.useCard,
      tags: [...new Set([...(a.tags ?? []), ...(b.tags ?? []), b.name])],
      pages: [
        ...new Set(
          [a.page, b.page, ...(a.pages ?? []), ...(b.pages ?? [])].filter((n): n is number => !!n)
        ),
      ],
      sources: [
        ...(a.sources ?? []),
        ...(b.sources ?? []),
        ...(b.quote ? [{ quote: b.quote, page: b.page, bookId: b.bookId }] : []),
      ],
      facts: mergeFacts([...(a.facts ?? []), ...(b.facts ?? [])]),
      links: [...(a.links ?? []), ...(b.links ?? [])],
      branches: [...(a.branches ?? []), ...(b.branches ?? [])],
    }
    for (const field of ['identity', 'appearance', 'goal', 'disclosure'] as const)
      merged[field] = join(a[field], b[field])
    result.set(to, merged)
    result.delete(id)
  }
  const rows = [...result.values()].map((e) => {
    const fix = (edges: Entry['links']) =>
      edges
        ?.map((l) => ({ ...l, to: dest(l.to) }))
        .filter(
          (l, i, all) =>
            l.to !== e.id && all.findIndex((x) => x.to === l.to && x.label === l.label) === i
        )
    return {
      ...e,
      links: fix(e.links),
      branches: fix(e.branches),
      facts: e.facts?.map((f) => ({
        ...f,
        related: f.related?.map(dest).filter((id) => id !== e.id),
      })),
    }
  })
  const assets = m.assets?.map((a) => (a.entryId ? { ...a, entryId: dest(a.entryId) } : a))
  return { entries: rows, assets }
}
