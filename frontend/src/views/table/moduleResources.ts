import api from '../../api/client'
import type { Resource } from './ResourcePicker'
import type { Module } from './store'
import { readBook, sections } from './prepImport'

export type Attachment = Resource & {
  page?: number
  digest?: string
  category?: string
  entryId?: string
  public?: boolean
  manualTitle?: boolean
  unlinked?: boolean
  recognized?: string
  suggested?: string
  original?: string
  origin?: string
  originTitle?: string
}
export type DocumentPart = {
  selectedPages?: number[]
  pdfRef?: import('./PdfBinding').PdfRef
  id: string
  title: string
  text: string
  first?: number
  local?: boolean
  edited?: boolean
  last?: number
}
export const labels = {
  book: '资料库',
  map: '地图',
  gallery: '画廊',
  audio: '音频',
  token: '棋子',
  model: '模型',
}
export const keyOf = (r: Resource) => r.kind + ':' + r.id
export function discardArt(items: Attachment[]) {
  const ids = items.filter((a) => a.id.startsWith('draft-')).map((a) => a.id)
  if (ids.length) void api.post('/table/media/discard', ids).catch(() => undefined)
}
export function resourceLink(r: Attachment) {
  if (r.id.startsWith('draft-')) return '/api/table/media/draft/' + encodeURIComponent(r.id)
  const base = {
    book: '/library/book/',
    map: '/maps/',
    gallery: '/gallery?image=',
    audio: '/audio/',
    token: '/tokens/',
    model: '/models/',
  }
  return (
    base[r.kind] +
    encodeURIComponent(r.id) +
    (r.kind === 'book' && r.first ? '?page=' + r.first : '')
  )
}
export function combine(items: Attachment[]) {
  return Array.from(new Map(items.map((r) => [keyOf(r), r])).values())
}
export function sources(m: Module) {
  const docs = [...(m.documents ?? [])]
  if (m.source?.trim())
    docs.unshift({ id: m.bookId ?? '', title: m.localName || m.title, text: m.source })
  return docs.flatMap((d) =>
    sections(d.text, 6000).map((text) => ({ bookId: d.local ? '' : d.id, title: d.title, text }))
  )
}
export async function collect(
  m: Module,
  items: Resource[],
  progress: (s: string) => void,
  signal: AbortSignal
) {
  const documents: DocumentPart[] = m.documents?.filter((d) => d.local) ?? []
  const warnings: string[] = []
  const books = items.filter((r) => r.kind === 'book')
  for (const r of books) {
    const first = r.first ?? 1,
      last = r.last ?? r.pages ?? 1
    const prior = m.documents?.find((d) => d.id === r.id && d.first === first && d.last === last)
    if (prior) {
      documents.push(prior)
      continue
    }
    try {
      const text = await readBook(r.id, first, last, (s) => progress(r.title + ' · ' + s), signal)
      documents.push({ id: r.id, title: r.title, first, last, text })
    } catch (e) {
      signal.throwIfAborted()
      warnings.push(r.title + ' · ' + String(e))
    }
  }
  signal.throwIfAborted()
  return { documents, warnings }
}
type Result = { resources: Attachment[]; warnings: string[]; folder: string }
export async function archiveMedia(
  m: Module,
  local: File | undefined,
  progress: (s: string) => void,
  signal: AbortSignal,
  commit: (items: Attachment[]) => void
) {
  const books = (m.resources ?? []).filter((r) => r.kind === 'book')
  const base = { moduleId: m.id, title: m.title.trim() || '未命名模组' }
  const warnings: string[] = []
  let items = m.assets ?? []
  const jobs: { label: string; origin: string; fetch: () => Promise<unknown> }[] = []
  for (const r of books) {
    const doc = m.documents?.find((d) => d.id === r.id)
    const pages =
      sourcePages(doc) ??
      sourcePages({
        id: r.id,
        title: r.title,
        text: '',
        first: r.first,
        last: r.last ?? r.pages ?? 1,
      }) ??
      []
    for (let i = 0; i < pages.length; i++) {
      const first = pages[i]
      while (i + 1 < pages.length && pages[i + 1] === pages[i] + 1 && pages[i + 1] - first < 100)
        i++
      const last = pages[i]
      jobs.push({
        label: r.title,
        origin: r.id,
        fetch: () => api.post('/table/media/book', { ...base, bookId: r.id, first, last }),
      })
    }
  }
  if (local)
    jobs.push({
      label: local.name,
      origin: 'local:' + local.name,
      fetch: () => api.upload('/table/media', local, base),
    })
  for (const [i, job] of jobs.entries()) {
    signal.throwIfAborted()
    progress('整理图片 ' + (i + 1) + ' / ' + jobs.length + ' · ' + job.label)
    try {
      const result = (await job.fetch()) as Result
      if (signal.aborted) discardArt(result.resources)
      signal.throwIfAborted()
      warnings.push(...result.warnings.map((w) => job.label + ' · ' + w))
      const existing = new Set(items.map((x) => x.digest || x.original || keyOf(x)))
      const duplicates = result.resources.filter((r) => existing.has(r.digest || keyOf(r)))
      discardArt(duplicates)
      items = combine([
        ...items,
        ...result.resources
          .filter((r) => !duplicates.includes(r))
          .map((r) => ({ ...r, origin: job.origin, originTitle: job.label })),
      ])
      commit(items)
    } catch (e) {
      signal.throwIfAborted()
      warnings.push(job.label + ' · ' + String(e))
    }
  }
  return warnings
}

export function sourcePages(doc?: DocumentPart) {
  if (!doc) return undefined
  if (doc.selectedPages) return [...new Set(doc.selectedPages)].sort((a, b) => a - b)
  if (doc.last != null) {
    const start = doc.first ?? 1
    const count = doc.last - start + 1
    return count > 0 && count <= 100000 ? Array.from({ length: count }, (_, i) => start + i) : []
  }
  const marked = [...doc.text.matchAll(/【第(\d+)页】/g)].map((x) => Number(x[1]))
  return marked.length
    ? [...new Set(marked)].sort((a, b) => a - b)
    : doc.first
      ? [doc.first]
      : undefined
}

// A source document may outlive its picker entry (older imports and MCP modules).
export function linkedResources(m: Module): Attachment[] {
  const refs = m.resources ?? []
  const ids = new Set(refs.filter((r) => r.kind === 'book').map((r) => r.id))
  const missing: Attachment[] = []
  for (const doc of m.documents ?? []) {
    if (doc.local || !doc.id || (!doc.first && !doc.selectedPages?.length) || ids.has(doc.id))
      continue
    ids.add(doc.id)
    const pages = doc.selectedPages?.length ? sourcePages(doc) : undefined
    const first = doc.first ?? pages?.[0] ?? 1
    const last = doc.last ?? pages?.at(-1) ?? first
    missing.push({
      id: doc.id,
      kind: 'book',
      title: doc.title,
      first,
      last,
      thumb: '/api/books/' + encodeURIComponent(doc.id) + '/thumbnail',
    })
  }
  return missing.length ? [...missing, ...refs] : refs
}
