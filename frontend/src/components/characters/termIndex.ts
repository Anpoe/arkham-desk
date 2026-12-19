import { content } from '../../api'
import type { ContentTypeDefinition } from './ContentEntryDetail'
export type Term = Awaited<ReturnType<typeof content.terms>>['terms'][number]

function buildIndex({ types, terms }: Awaited<ReturnType<typeof content.terms>>) {
  const names = new Map<string, Term[]>()
  const prefixes = new Map<string, string[]>()
  for (const term of terms) {
    const name = term[0]?.trim()
    if (!name || name.length < 2 || !/\p{L}/u.test(name)) continue
    if (!names.has(name)) {
      names.set(name, [])
      const key = name.slice(0, 2)
      const list = prefixes.get(key) || []
      list.push(name)
      prefixes.set(key, list)
    }
    names.get(name)!.push(term)
  }
  for (const list of prefixes.values()) list.sort((a, b) => b.length - a.length)
  for (const list of names.values())
    list.sort((a, b) => Number(b[1] === 'spell') - Number(a[1] === 'spell'))
  return { names, prefixes, types: types as Record<string, ContentTypeDefinition> }
}
export type Index = ReturnType<typeof buildIndex>

type Entry = { readers: number; index?: Index; request: Promise<Index> }
const cache = new Map<string, Entry>()

export function cachedTerms(id: string) {
  return cache.get(id)?.index
}

// A sheet holds one reference even when every detail is collapsed.
export function retainTerms(id: string, ready?: (index: Index) => void) {
  let item = cache.get(id)
  if (!item) {
    const request = Promise.resolve()
      .then(() => content.terms(id))
      .then(buildIndex)
    const entry: Entry = { readers: 0, request }
    cache.set(id, entry)
    request.then(
      (index) => {
        entry.index = index
      },
      () => {
        if (cache.get(id) === entry) cache.delete(id)
      }
    )
    item = entry
  }
  item.readers++
  let active = true
  if (ready && !item.index)
    item.request.then(
      (index) => {
        if (active) ready(index)
      },
      () => {}
    )
  return () => {
    active = false
    if (!--item.readers && cache.get(id) === item) cache.delete(id)
  }
}
