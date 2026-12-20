import { getPrepTools } from './prepTemplates'
import type { Entry, EntityName, Module, Settings, PrepFocus, System } from './store'
import { sections } from './prepImport'
import type { sources } from './moduleResources'
import { mergeFacts, mergeParsed, resolveLinks } from './notes'

type Part = ReturnType<typeof sources>[number]
export type Progress = {
  suggestedTitle?: string
  source: string
  parts: (Part & { focus: PrepFocus; group: number })[]
  batches: string[]
  indexed: number
  index: EntityName[]
  rows: Entry[][]
  checked: number
  supplements: Entry[]
  warnings: string
  preview: Entry[]
}

export const focusLabels: Record<PrepFocus, string> = {
  all: '综合提取',
  world: '背景、人物与事件',
  mechanics: '物品、规则与结局',
  play: '场景与线索',
}

// Read each section once with all tools available.
export function prepTasks(parts: Part[]): Progress['parts'] {
  return parts.map((part, group) => ({ ...part, group, focus: 'all' }))
}

export function proofTasks(parts: Part[]) {
  return parts.flatMap((part, group) =>
    sections(part.text, 5200).map((text) => ({ ...part, text, group }))
  )
}

export function sourceKey(m: Module, _settings: Settings, parts: Part[]) {
  return JSON.stringify(['section-all-v4', getPrepTools(m.system), m.system, m.title, parts])
}

// Preserve paragraph boundaries and repeat only the page marker when splitting within a page.
export function divide(text: string) {
  if (text.length <= 1200) return [text]
  const mid = Math.floor(text.length / 2)
  const radius = Math.floor(mid / 3)
  let cut = mid
  for (const boundary of [
    /\n(?=【第\d+页】)/g,
    /\n\n(?!(?:\||护甲等级|生命值|速度|力量|挑战等级|AC\b|HP\b|Speed\b|CR\b))/gi,
    /\n/g,
    /[。！？]/g,
  ]) {
    const candidates = [...text.slice(mid - radius, mid + radius).matchAll(boundary)]
    if (!candidates.length) continue
    cut =
      mid -
      radius +
      candidates.reduce((a, b) =>
        Math.abs(a.index - radius) <= Math.abs(b.index - radius) ? a : b
      ).index +
      1
    break
  }
  if (/^[\uDC00-\uDFFF]/.test(text.slice(cut))) cut++
  const marker = text.lastIndexOf('【第', cut)
  if (
    marker >= 0 &&
    marker < cut &&
    marker + (text.slice(marker).match(/^【第\d+页】/)?.[0].length ?? 0) > cut
  )
    cut = marker
  const left = text.slice(0, cut),
    right = text.slice(cut)
  const page = left.match(/【第\d+页】/g)?.at(-1) ?? ''
  return [left, (/^【第\d+页】/.test(right) ? '' : page) + right]
}

export function previewEntries(job: Progress, existing: Entry[] = [], system: System = 'coc') {
  return resolveLinks(existing, mergeParsed(job.rows.flat(), job.supplements, system))
}

// Preserve edited fields without freezing previously unresolved edges or source metadata.
export function reconcile(m: Module, generated: Entry[]) {
  const previous = new Map(m.prep?.preview.map((e) => [e.id, e]))
  const current = new Map(m.entries.map((e) => [e.id, e]))
  const base = m.entries.filter((e) => !previous.has(e.id))
  const additions = generated.flatMap((e) => {
    const prior = previous.get(e.id)
    if (!prior) return [e]
    const edited = current.get(e.id)
    if (!edited) return []
    const result = { ...e }
    for (const field of new Set([...Object.keys(prior), ...Object.keys(edited)]) as Set<
      keyof Entry
    >) {
      if (JSON.stringify(prior[field]) === JSON.stringify(edited[field])) continue
      if (field === 'facts') {
        const extra =
          e.facts?.filter(
            (f) =>
              !prior.facts?.some(
                (old) => old.label === f.label && old.text === f.text && old.page === f.page
              )
          ) ?? []
        result.facts = mergeFacts([...(edited.facts ?? []), ...extra])
      } else Object.assign(result, { [field]: edited[field] })
    }
    return [result]
  })
  if (!generated.length) return base
  const all = [...base, ...additions]
  const ids = new Set(all.map((e) => e.id))
  return all.map((e) => ({
    ...e,
    facts: e.facts?.map((f) => ({ ...f, related: f.related?.filter((id) => ids.has(id)) })),
    links: e.links?.filter((l) => ids.has(l.to)),
    branches: e.branches?.filter((l) => ids.has(l.to)),
  }))
}

export function qualityIssues(
  text: string,
  entries: Entry[],
  known: Entry[] = entries,
  system: System = 'coc'
) {
  const tools = getPrepTools(system)
  const issues: string[] = []
  const kinds = new Set(entries.map((e) => e.kind))
  const events = entries.filter((e) => e.kind === '事件')
  if (kinds.has('时间线') || (!events.length && /^(时间线|事件年表|大事记)\s*$/m.test(text)))
    issues.push('请核对时间线是否已逐项建事件')
  if (/玩家须知|创建人物卡|冒险导入/.test(text) && !kinds.has('导入')) issues.push('请核对玩家导入')
  if (system === 'dnd') {
    if (/^\s*(?:传闻|谣言|关键线索)[：:\s]/m.test(text) && !kinds.has('传闻与线索'))
      issues.push('请核对传闻与线索')
    if (/任务钩子|支线任务|任务奖励/.test(text) && !kinds.has('任务')) issues.push('请核对任务')
    if (/挑战等级|\bCR\b|数据块/.test(text) && !kinds.has('怪物')) issues.push('请核对怪物数据块')
    if (/魔法物品|战利品|需要同调/.test(text) && !kinds.has('宝藏与物品'))
      issues.push('请核对宝藏与物品')
    if (
      !kinds.has('随机表') &&
      (/随机表|(?:骰子|掷骰|随机).{0,12}(?:下表|表中)/.test(text.replace(/\s+/g, '')) ||
        (/随机遭遇|漫游怪物表|1d\d+|d100/.test(text) && /^\s*\|/m.test(text)))
    )
      issues.push('请核对随机表')
  } else {
    if (/^\s*(?:关键)?线索[：:\s]/m.test(text) && !kinds.has('线索')) issues.push('请核对独立线索')
  }
  if (/不同结局|结局一|冒险结局/.test(text) && !kinds.has('结局')) issues.push('请核对结局')
  const pages = new Set([...text.matchAll(/【第(\d+)页】/g)].map((m) => Number(m[1])))
  const ids = new Map(known.map((e) => [e.id, e]))
  const connected = new Set<string>()
  for (const e of entries) {
    const tool = tools[e.kind]
    if (!tool && !['待核对', '时间线', '便签'].includes(e.kind))
      issues.push('未识别分类 · ' + e.kind + ' · ' + e.name)
    if (!e.text.trim()) issues.push('缺正文 · ' + e.name)
    if (e.kind === '事件' && e.when && e.order == null) issues.push('已标时间但缺排序 · ' + e.name)
    if (
      tool?.gated &&
      e.disclosure &&
      e.disclosure.split(/\r?\n/).some((line) => line.trim() && !/^\[.+?\].+?→.+/.test(line.trim()))
    )
      issues.push('披露格式待核对 · ' + e.name)
    if (pages.size) {
      const refs = [e.page, ...(e.pages ?? []), ...(e.sources ?? []).map((r) => r.page)].filter(
        (n): n is number => n != null
      )
      if (!refs.length) issues.push('无页码 · ' + e.name)
      else if (refs.some((n) => !pages.has(n))) issues.push('页码不在原文内 · ' + e.name)
    }
    for (const f of e.facts ?? []) {
      for (const id of f.related ?? []) {
        if (!ids.has(id) || id === e.id) issues.push('无效事实关联 · ' + e.name + ' · ' + f.label)
        else {
          connected.add(e.id)
          connected.add(id)
        }
      }
    }
    for (const l of [...(e.links ?? []), ...(e.branches ?? [])]) {
      const target = ids.get(l.to)
      if (!target || target.id === e.id) {
        issues.push('无效关联 · ' + e.name + ' → ' + l.to + '（' + l.label + '）')
        continue
      }
      if (e.kind !== '人物' && target.kind === '人物' && /^(任职于|受雇于)$/.test(l.label))
        issues.push('请核对关系方向 · ' + e.name + ' → ' + target.name + '（' + l.label + '）')
      connected.add(e.id)
      connected.add(l.to)
    }
  }
  if (
    entries.filter((e) => e.kind === '结局').length > 1 &&
    entries.some((e) => e.kind === '场景') &&
    !entries.some((e) => e.branches?.some((b) => ids.get(b.to)?.kind === '结局'))
  )
    issues.push('多个结局尚未接入剧情分支，请核对场景与结局的对应条件')
  if (entries.length > 1)
    for (const e of entries) {
      if (
        ['线索', '传闻与线索', '事件', '场景', '规则', '任务'].includes(e.kind) &&
        !connected.has(e.id)
      )
        issues.push('独立条目，核对原文是否有关联 · ' + e.name)
    }
  return issues
}

export function needsProof(
  text: string,
  entries: Entry[],
  all: Entry[] = entries,
  system: System = 'coc'
) {
  const missing: string[] = []
  const local = new Set(entries.map((e) => e.id))
  const linked = resolveLinks(
    all.filter((e) => !local.has(e.id)),
    entries,
    missing
  )
  if (missing.length) return true
  return qualityIssues(text, linked, all, system).some((issue) => !issue.startsWith('独立条目'))
}
