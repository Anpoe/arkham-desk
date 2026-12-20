import type { Entry, Module, EntityName } from './store'
import type { Story } from './story'
import { storyKey } from './story'
import type { DocumentPart } from './moduleResources'

export type Outline = {
  start: number
  name: string
  summary: string
  entities: EntityName[]
  continuation?: boolean
}
export type Cut = { start: number; name: string }

export function chapterOrder(story: Story, members: Module[]) {
  const positions = new Map(story.order?.map((id, i) => [id, i]))
  return [...members].sort(
    (a, b) =>
      (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity) ||
      (positions.has(a.id) ? 0 : (a.editedAt ?? 0) - (b.editedAt ?? 0))
  )
}

export function statusOf(m: Module) {
  return m.chapterStatus ?? (m.prep ? '未备团' : m.entries.length ? '已备团' : '未备团')
}

// Store offsets into the unmodified text, including skipped PDF pages and CRLFs.
export function bookUnits(text: string) {
  const pages = [...text.matchAll(/^【第(\d+)页】/gm)]
  const paged =
    pages.length > 0 &&
    !text.slice(0, pages[0].index).trim() &&
    pages.every((p, i) => !i || Number(p[1]) > Number(pages[i - 1][1]))
  const offsets = paged
    ? pages.map((p, i) => ({ number: Number(p[1]), offset: i ? p.index : 0 }))
    : [...text.matchAll(/^[^\r\n]+(?:\r\n?|\n|$)|^(?:\r\n?|\n)/gm)].map((p, i) => ({
        number: i + 1,
        offset: p.index,
      }))
  const units = offsets.map(({ number, offset }, i) => ({
    number,
    offset,
    text: text.slice(offset, offsets[i + 1]?.offset),
  }))
  return { paged, units }
}
export type Units = ReturnType<typeof bookUnits>['units']

export function detect(units: Units, fallback: string): Cut[] {
  const numbered: Cut[] = [],
    markdown: Cut[] = []
  for (const u of units) {
    const lines = u.text
      .replace(/^\s*【第\d+页】/, '')
      .trim()
      .split(/\r?\n/, 4)
    for (const line of lines) {
      const name = line.trim().replace(/^#{1,6}\s*/, '')
      if (!name || name.length > 72 || /[.…·]{2,}\s*\d+$/.test(name)) continue
      if (
        /^(第\s*[零〇一二三四五六七八九十百\d]+\s*[章幕部卷]|序章|终章|尾声|序幕|前言|附录|chapter\s+[\divxlc]+\b|prologue\b|epilogue\b)/i.test(
          name
        )
      ) {
        if (numbered.at(-1)?.name !== name) numbered.push({ start: u.number, name })
        break
      }
      if (/^#{1,2}\s/.test(line.trim())) {
        markdown.push({ start: u.number, name })
        break
      }
    }
  }
  return completeCuts(units, numbered.length ? numbered : markdown, fallback)
}

export function completeCuts(units: Units, cuts: Cut[], fallback: string) {
  const result = [
    ...new Map(cuts.map((c) => [c.start, { name: c.name, start: c.start }])).values(),
  ].sort((a, b) => a.start - b.start)
  if (units.length && result[0]?.start !== units[0].number) {
    const preface = units.slice(
      0,
      units.findIndex((u) => u.number === result[0]?.start)
    )
    if (result.length && !preface.some((u) => u.text.trim())) result[0].start = units[0].number
    else
      result.unshift({
        start: units[0].number,
        name: result.length ? '卷首资料' : fallback || '第一章',
      })
  }
  return result
}

export function scanParts(units: Units) {
  const parts: string[] = []
  let current = ''
  for (const u of units) {
    const prefix = '【位置' + u.number + '】'
    for (let i = 0; i < u.text.length; i += 28000) {
      const line = prefix + u.text.slice(i, i + 28000) + '\n'
      if (current.length + line.length > 30000) {
        parts.push(current)
        current = ''
      }
      current += line
    }
  }
  if (current) parts.push(current)
  return parts
}

export function makeChapters(
  m: Module,
  doc: DocumentPart | undefined,
  storyId: string,
  cuts: Cut[],
  outlines: Outline[],
  uid: () => string
) {
  const text = doc?.text ?? m.source ?? ''
  const { units, paged } = bookUnits(text)
  const positions = new Map(units.map((u, i) => [u.number, i]))
  if (!cuts.length || cuts[0].start !== units[0]?.number) throw Error('首章必须从原文开头开始')
  return cuts.map(({ start, name }, i): Module => {
    const from = positions.get(start)
    const end = cuts[i + 1]?.start ?? Infinity
    if (from === undefined || start >= end || !name.trim())
      throw Error('请填写章名，起点须在原文中且逐章递增')
    const to = positions.get(end) ?? units.length
    const source = text.slice(units[from].offset, units[to]?.offset)
    if (!source.trim()) throw Error('章节内容不能为空')
    const last = units[to - 1].number
    const bookId = doc ? (doc.local ? undefined : doc.id) : m.bookId
    return {
      id: uid(),
      storyId,
      system: m.system,
      title: name.trim(),
      entries: [],
      source: bookId && doc ? undefined : source,
      documents: bookId && doc ? [{ ...doc, first: start, last, text: source }] : undefined,
      bookId: doc ? undefined : bookId,
      pdfRef: doc ? doc.pdfRef : m.pdfRef,
      localName: bookId && doc ? undefined : (doc?.title ?? m.localName),
      chapterIndex: outlines.filter((o) => o.start >= start && o.start < end),
      resources: m.resources
        ?.filter((r) => r.kind === 'book' && r.id === bookId)
        .map((r) => ({ ...r, first: start, last })),
      assets: paged
        ? m.assets
            ?.filter(
              (a) =>
                a.page &&
                a.page >= start &&
                a.page <= last &&
                (!a.origin ||
                  a.origin === bookId ||
                  a.origin === 'local:' + (doc?.title ?? m.localName))
            )
            .map((a) => ({ ...a, entryId: undefined }))
        : undefined,
    }
  })
}

export function globalNames(members: Module[]) {
  const map = new Map<string, EntityName>()
  for (const m of members) {
    const names = (m.chapterIndex ?? []).flatMap((o) => o.entities)
    for (const e of [
      ...names,
      ...m.entries.filter((e) =>
        ['人物', '组织', '地点', '物品', '派系', '线索', '传闻与线索'].includes(e.kind)
      ),
    ]) {
      if (!e.name.trim()) continue
      const key = e.kind + '\n' + e.name
      const aliases = 'aliases' in e ? e.aliases : []
      map.set(key, {
        name: e.name,
        kind: e.kind,
        aliases: [...new Set([...(map.get(key)?.aliases ?? []), ...aliases])],
      })
    }
  }
  return [...map.values()]
}

export function campaignMap(story: Story, members: Module[]): Entry[] {
  const ids = new Set(members.map((m) => m.id))
  const owners = new Map<string, string[]>()
  return members.map((m) => {
    const saved = story.map?.find((e) => e.id === m.id)
    const links = saved?.links?.filter((l) => ids.has(l.to)) ?? []
    for (const e of m.entries) {
      const key = storyKey(m, e)
      const others = owners.get(key) ?? []
      for (const to of others) {
        if (!links.some((l) => l.to === to && l.label === e.name)) {
          const derived = { to, label: e.name, derived: true }
          links.push(derived)
        }
      }
      owners.set(key, [...others, m.id])
    }
    return {
      ...saved,
      id: m.id,
      kind: '章节',
      identity: statusOf(m),
      name: m.title,
      text: '',
      links,
    }
  })
}

export function manualMap(map: Entry[]) {
  return map.map((e) => ({ ...e, links: e.links?.filter((link) => !('derived' in link)) }))
}
