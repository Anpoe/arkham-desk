import { hasPrepKind } from './prepTemplates'
import type { Entry, System } from './store'

const key = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\s·•・‧]/g, '')
    .toLowerCase()

export function resolveLinks(existing: Entry[], added: Entry[], unresolved: string[] = []) {
  const names = new Map<string, Entry[]>()
  for (const e of [...existing, ...added]) {
    const name = key(e.name)
    if (!names.has(name)) names.set(name, [])
    names.get(name)!.push(e)
  }
  function resolve(links: Entry['links'], source: Entry, type: string) {
    const seen = new Set<string>()
    return links?.flatMap((l) => {
      const raw = key(l.to)
      const typed = raw.match(/^([^:]+):(.+)$/)
      let targets = names.get(raw)
      if (!targets && typed && (hasPrepKind(typed[1]) || typed[1] === '时间线')) {
        let title = typed[2]
        while (title.startsWith(typed[1] + ':')) title = title.slice(typed[1].length + 1)
        targets = names.get(title)?.filter((e) => e.kind === typed[1])
      }
      // An explicit relationship can distinguish a site from a same-named institution.
      if (targets && targets.length > 1 && type === '关联') {
        const candidateKinds = /^(工作地点|发生地点|所在地|发生于|发生地|地处)$/.test(l.label)
          ? ['地点']
          : /^(所属组织|所属机构|所属势力|所属派系)$/.test(l.label)
            ? ['组织', '派系']
            : []
        const candidates = targets.filter((e) => candidateKinds.includes(e.kind))
        if (candidates.length === 1) targets = candidates
      }
      if (targets?.length !== 1 || targets[0].id === source.id) {
        const reason = !targets?.length
          ? '未找到目标'
          : targets.length > 1
            ? '同名目标'
            : '指向自身'
        unresolved.push(
          type + ' · ' + source.name + ' → ' + l.to + '（' + l.label + '，' + reason + '）'
        )
        return []
      }
      const to = targets[0].id
      const edge = JSON.stringify([to, l.label])
      if (seen.has(edge)) return []
      seen.add(edge)
      return [{ ...l, to }]
    })
  }
  return added.map((e) => ({
    ...e,
    facts: e.facts?.map((f) => ({
      ...f,
      related: resolve(
        f.related?.map((to) => ({ to, label: f.label })),
        e,
        '事实'
      )?.map((l) => l.to),
    })),
    links: resolve(e.links, e, '关联'),
    branches: resolve(e.branches, e, '分支'),
  }))
}
export function removeNote(entries: Entry[], id: string) {
  return entries
    .filter((e) => e.id !== id)
    .map((e) => ({
      ...e,
      facts: e.facts?.map((f) => ({ ...f, related: f.related?.filter((to) => to !== id) })),
      branches: e.branches?.filter((l) => l.to !== id),
      links: e.links?.filter((l) => l.to !== id),
    }))
}
export function related(entries: Entry[], e: Entry) {
  return entries.flatMap((a) =>
    (a.links ?? []).flatMap((link, i) => {
      if (a.id !== e.id && link.to !== e.id) return []
      const target = a.id === e.id ? entries.find((b) => b.id === link.to) : a
      return target ? [{ target, source: a, index: i, label: link.label }] : []
    })
  )
}

type Source = NonNullable<Entry['sources']>[number]

function references(e: Entry) {
  const refs: Source[] = [...(e.sources ?? [])]
  for (const f of e.facts ?? []) {
    if ((f.page || f.quote) && !refs.some((r) => r.page === f.page && r.quote === f.quote))
      refs.push({ bookId: e.bookId, title: e.sources?.[0]?.title, page: f.page, quote: f.quote })
  }
  const pages = [...new Set([e.page, ...(e.pages ?? [])].filter((n): n is number => n != null))]
  for (const page of pages) {
    if (!refs.some((r) => r.page === page && (r.bookId ?? e.bookId) === e.bookId)) {
      refs.push({ bookId: e.bookId, page, quote: page === e.page ? e.quote : undefined })
    }
  }
  if (e.quote && !refs.some((r) => r.quote === e.quote))
    refs.push({ bookId: e.bookId, page: e.page, quote: e.quote })
  return refs
}

function mergeReferences(e: Entry, refs: Source[]) {
  const unique = new Map(refs.map((r) => [JSON.stringify([r.bookId, r.title, r.page, r.quote]), r]))
  if (unique.size) e.sources = [...unique.values()]
  const pages = [...new Set(refs.flatMap((r) => (r.page == null ? [] : [r.page])))].sort(
    (a, b) => a - b
  )
  if (pages.length) {
    e.pages = pages
    e.page ??= pages[0]
  }
}

function instance(e: Entry) {
  // Same labels aren't evidence that two physical copies, rooms or events are identical.
  if (e.kind === '事件')
    return [e.when?.trim(), e.order, e.when || e.order != null ? undefined : e.text]
  // A different description or set of links does not imply another copy.
  if (e.kind === '物品')
    return (
      e.text.match(
        /^(原本|手抄本|第[一二三四五六七八九十\d]+(?:册|份|本|件))(?=[，。：「\s]|$)/
      )?.[1] ?? null
    )
  return null
}

export function mergeFacts(facts: Entry['facts']): Entry['facts'] {
  if (!facts?.length) return undefined
  const unique = new Map<string, NonNullable<Entry['facts']>[number]>()
  for (const f of facts) {
    const k = JSON.stringify([f.label.trim(), f.text.trim(), f.page, f.quote?.trim()])
    const prior = unique.get(k)
    const related = [...new Set([...(prior?.related ?? []), ...(f.related ?? [])])]
    unique.set(k, { ...f, related: related.length ? related : undefined })
  }
  return [...unique.values()]
}

function mergeProfileLines(existing: string | undefined, incoming: string) {
  const lines = [existing, incoming]
    .flatMap((v) => v?.split('\n') ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
  const kept: string[] = []
  for (const line of lines) {
    const k = key(line)
    if (!k) continue
    const dupIdx = kept.findIndex((x) => {
      const xk = key(x)
      return xk === k || xk.includes(k) || k.includes(xk)
    })
    if (dupIdx === -1) kept.push(line)
    else if (key(line).length > key(kept[dupIdx]).length) kept[dupIdx] = line
  }
  return kept.join('\n')
}

// Only consolidate generated duplicates in the current batch. Keep hand edits intact.
export function mergeParsed(entries: Entry[], supplements: Entry[] = [], system: System = 'coc') {
  const result = new Map<string, Entry>()
  const seenText = new Map<string, Set<string>>()
  const idsByTitle = new Map<string, string[]>()
  for (const [i, e] of [...entries, ...supplements].entries()) {
    const title = JSON.stringify([e.bookId ?? e.sources?.[0]?.title, e.kind, key(e.name)])
    const candidates = idsByTitle.get(title) ?? []
    const proof = i >= entries.length
    const target = proof && candidates.length === 1 ? result.get(candidates[0]) : undefined
    const sameEvent = e.kind !== '事件' || (target?.when === e.when && target?.order === e.order)
    const id = target && sameEvent ? candidates[0] : JSON.stringify([title, instance(e)])
    const prior = result.get(id)
    const refs = references(e)
    if (!prior) {
      const row = { ...e, facts: mergeFacts(e.facts) }
      idsByTitle.set(title, [...candidates, id])
      mergeReferences(row, refs)
      result.set(id, row)
      seenText.set(id, new Set([e.text]))
      continue
    }
    mergeReferences(prior, [...(prior.sources ?? []), ...refs])
    const texts = seenText.get(id)!
    if (!e.templateOnly && e.numbers) prior.templateOnly = false
    prior.templateName ||= e.templateName
    if (e.numbers && prior.numbers !== e.numbers)
      prior.numbers = [prior.numbers, e.numbers].filter(Boolean).join('\n')
    prior.facts = mergeFacts([...(prior.facts ?? []), ...(e.facts ?? [])])
    if (
      (!proof || !e.facts?.length) &&
      e.text &&
      !texts.has(e.text) &&
      !prior.text.includes(e.text)
    ) {
      texts.add(e.text)
      const sep = e.text.startsWith('【') ? '\n' : ''
      prior.text += '\n' + (e.page ? '【第' + e.page + '页】' + sep : '') + e.text
    }
    prior.order ??= e.order
    prior.page ??= e.page
    prior.secret = prior.secret || e.secret
    if (e.global) prior.global = true
    for (const k of ['identity', 'appearance', 'goal', 'disclosure', 'when'] as const) {
      if (e[k] && prior[k] !== e[k]) {
        if (system === 'dnd' && (k === 'identity' || k === 'appearance' || k === 'goal')) {
          prior[k] = mergeProfileLines(prior[k], e[k]!)
        } else if (system === 'dnd' && k === 'disclosure') {
          const seen = new Set<string>()
          prior[k] = [prior[k], e[k]]
            .flatMap((v) => v?.split('\n') ?? [])
            .map((s) => s.trim())
            .filter((s) => {
              const nk = key(s)
              if (!nk || seen.has(nk)) return false
              seen.add(nk)
              return true
            })
            .join('\n')
        } else {
          prior[k] = [...new Set([prior[k], e[k]].flatMap((v) => v?.split('\n') ?? []))].join('\n')
        }
      }
    }
    prior.tags = [...new Set([...(prior.tags ?? []), ...(e.tags ?? [])])]
    for (const k of ['links', 'branches'] as const) {
      const edges = [...(prior[k] ?? []), ...(e[k] ?? [])]
      prior[k] = edges.filter(
        (edge, i) => edges.findIndex((x) => x.to === edge.to && x.label === edge.label) === i
      )
    }
    if (
      system === 'dnd' &&
      prior.kind === '怪物' &&
      /(护甲等级|生命值|\bAC\b|\bHP\b)/.test(prior.text)
    ) {
      prior.text = prior.text.replace(/^待补数据块[。：:\s]*/, '').trim()
    }
  }
  return [...result.values()]
}
