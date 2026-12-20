import type { Entry, EntityName } from './store'
import { hasPrepKind } from './prepTemplates'

const key = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\s·•・‧]/g, '')
    .toLowerCase()
type Source = { text: string; bookId?: string }

// Plan only against this import's source, never a different chapter's text.
export function coveragePlan(index: EntityName[], rows: Entry[], parts: Source[]) {
  const aliases = new Map<string, Set<string>>()
  const spellings = new Map<string, Set<string>>()
  for (const e of index) {
    const names = spellings.get(key(e.name)) ?? new Set<string>()
    for (const n of [e.name, ...e.aliases]) {
      if (!key(n)) continue
      names.add(n)
      const owners = aliases.get(key(n)) ?? new Set<string>()
      owners.add(key(e.name))
      aliases.set(key(n), owners)
    }
    spellings.set(key(e.name), names)
  }
  const canonical = (name: string) => {
    const id = key(name),
      owners = aliases.get(id)
    return owners?.size === 1 ? [...owners][0] : id
  }
  const sources = parts.map((p) => key(p.text))
  const plans = parts.map(() => [] as string[])
  for (const book of new Set(parts.map((p) => p.bookId))) {
    const local = rows.filter((e) => e.bookId === book)
    const known = new Set(local.filter((e) => e.kind !== '待核对').map((e) => canonical(e.name)))
    const wanted = new Map<string, string>()
    for (const row of local) {
      for (const edge of [...(row.links ?? []), ...(row.branches ?? [])]) {
        const typed = edge.to.match(/^([^:：]+)[:：](.+)$/)
        const n = (typed && hasPrepKind(typed[1]) ? typed[2] : edge.to).trim()
        if (n) wanted.set(canonical(n), n)
      }
    }
    for (const e of index) if (e.standalone) wanted.set(canonical(e.name), e.name)
    for (const [id, name] of wanted) {
      if (!id || known.has(id)) continue
      const variants = [...new Set([name, ...(spellings.get(id) ?? [])].map(key))].filter(
        (n) => n && canonical(n) === id
      )
      let best = -1,
        score = 0
      for (const [i, p] of parts.entries()) {
        if (p.bookId !== book) continue
        const hits = variants.reduce((sum, n) => sum + sources[i].split(n).length - 1, 0)
        if (hits > score) {
          best = i
          score = hits
        }
      }
      if (best !== -1) {
        const chosen = [...(spellings.get(id) ?? [])].find((n) => key(n) === id) ?? name
        if (!plans[best].includes(chosen)) plans[best].push(chosen)
      }
    }
  }
  return plans.flatMap((names, i) =>
    Array.from({ length: Math.ceil(names.length / 8) }, (_, j) => ({
      i,
      names: names.slice(j * 8, j * 8 + 8),
    }))
  )
}

// A model can finish valid JSON after only covering the opening paragraphs.
export function needsCoverageReview(
  text: string,
  rows: Entry[],
  index: EntityName[],
  system: string
) {
  const compact = key(text)
  const kinds = new Set(rows.map((e) => e.kind))
  if (
    system === 'dnd' &&
    !kinds.has('随机表') &&
    /随机表|(?:骰子|掷骰|随机).{0,12}(?:下表|表中)|(?:下表|表中).{0,12}(?:掷骰|随机)/.test(compact)
  )
    return true
  if (!kinds.has('真相') && /模组真相|幕后真相|事件真相/.test(compact)) return true
  if (compact.length < 1200) return false
  const seen = new Set(rows.map((e) => key(e.name)))
  const relevant = index.filter(
    (e) => e.standalone && [e.name, ...e.aliases].some((n) => key(n) && compact.includes(key(n)))
  )
  const missing = relevant.filter((e) => ![e.name, ...e.aliases].some((n) => seen.has(key(n))))
  return (
    (!rows.length && relevant.length > 0) ||
    (missing.length >= 4 && missing.length * 2 >= relevant.length && kinds.size <= 5)
  )
}
