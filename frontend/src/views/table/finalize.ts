import { bindSettings, reviewModule, type Entry, type Module, type Settings } from './store'
import { getPrepTools } from './prepTemplates'

const marker = /【第\s*\d+\s*页】/g
const fields = ['text', 'identity', 'appearance', 'goal', 'numbers', 'templateName'] as const
function values(e: Entry) {
  return (
    fields
      .map((k) => e[k] ?? '')
      .join('\n')
      .replace(marker, '')
      .normalize('NFKC')
      .replace(/−/g, '-')
      .match(/[+-]?\d*[dD]\d+(?:[+-]\d+)?|[+-]?\d+(?:\.\d+)?%?|N\/A/gi)
      ?.map((v) => v.toUpperCase()) ?? []
  )
}
export function changedValues(a: Entry, b: Entry) {
  return values(a).sort().join('|') !== values(b).sort().join('|')
}

// Catch swapped values even where the set of numbers is unchanged.
function losesData(a: Entry, b: Entry) {
  if (changedValues(a, b) || fields.some((k) => a[k]?.trim() && !b[k]?.trim())) return true
  const bindings = (e: Entry) =>
    [e.text, e.numbers]
      .join('\n')
      .normalize('NFKC')
      .match(
        /(?:护甲等级|生命值|力量|敏捷|体质|智力|感知|魅力|\b(?:STR|CON|SIZ|DEX|APP|INT|POW|EDU|HP|MP|SAN|MOV|DB|DC))\s*:?\s*[+-]?\d+/gi
      )
      ?.map((s) => s.replace(/[\s:]/g, '').toUpperCase()) ?? []
  const next = new Set(bindings(b))
  if (bindings(a).some((v) => !next.has(v))) return true
  const prose = (e: Entry) =>
    fields
      .map((k) => e[k] ?? '')
      .join('')
      .replace(/【[^】]+】|\s/g, '')
  return prose(a).length > 60 && prose(b).length < prose(a).length * 0.45
}
export async function finalize(
  m: Module,
  settings: Settings,
  rows: Entry[],
  status: (s: string) => void,
  signal: AbortSignal,
  warnings: string[]
) {
  const result = rows.map((e) => ({ ...e, text: e.text.replace(marker, '').trim() }))
  const batches: Entry[][] = []
  let size = 0
  for (const e of result) {
    if (['待核对', '随机表'].includes(e.kind)) continue
    if (
      !['人物', '怪物'].includes(e.kind) &&
      !/\d|[：:]/.test(e.text) &&
      !e.numbers &&
      !e.templateName &&
      !e.facts?.length &&
      !e.identity &&
      !e.appearance &&
      !e.goal &&
      e.text.length < 40 &&
      !e.text.includes('\n') &&
      (e.pages?.length ?? 0) < 2
    )
      continue
    const length = JSON.stringify(e).length
    if (
      !batches.length ||
      size + length > 14000 ||
      batches.at(-1)!.length >= 12 ||
      batches.at(-1)![0].bookId !== e.bookId ||
      !!batches.at(-1)![0].secret !== !!e.secret
    ) {
      batches.push([])
      size = 0
    }
    batches.at(-1)!.push(e)
    size += length
  }
  for (const [i, batch] of batches.entries()) {
    signal.throwIfAborted()
    status('第 5 步 · 最终整理 ' + (i + 1) + '/' + batches.length)
    try {
      // Appendix stat blocks can be several batches away from the named NPC.
      const profiles = batch
        .filter((e) => e.kind === '人物' || e.kind === '怪物')
        .map((e) => [e.identity, e.text, e.templateName].join(' '))
        .join('\n')
      const candidates = rows
        .filter(
          (e) =>
            e.bookId === batch[0].bookId &&
            (!e.secret || batch[0].secret) &&
            e.kind === '怪物' &&
            (e.numbers || /护甲等级|生命值|HP/.test(e.text)) &&
            profiles.includes(e.name) &&
            !batch.some((x) => x.id === e.id)
        )
        .map((e) => e.name)
      const response = await reviewModule(
        bindSettings({ ...m, entries: batch }, settings),
        '逐条检查人物与怪物，把战斗数据从正文移到numbers，保留每项原值和自定义数值。source中的模板候选仅供统一名称，不可据此推断角色身份。仅当原稿明确使用相应数据时设置templateName，职业数据块优先于种族描述。仅附录数据块且没有遭遇用途时标记templateOnly。不要修改名称、关联、分支和披露条件。仅整理现有条目，逐条语义去重并按互动职能校正人物/怪物。把身份、外貌、目标错放的信息移回适当小节。优先固定小节，未覆盖的自建具体小节。去除页码标题。不得丢失独有信息、条件、秘密、数值或自定义标题。区分阶段和视角，冲突并列。仅返回修改字段，改动正文时返回完整text。不要新增或合并条目。',
        candidates.length
          ? JSON.stringify({ 同书其他批次数值模板候选: [...new Set(candidates)].slice(0, 50) })
          : '',
        signal
      )
      warnings.push(...(response.warnings ?? []))
      for (const patch of response.changes) {
        const e = batch.find((x) => x.id === patch.id)
        if (!e) continue
        const next = { ...e }
        for (const k of fields)
          if (typeof patch[k] === 'string') next[k] = patch[k]!.replace(marker, '').trim()
        if (
          patch.kind &&
          ['人物', '怪物'].includes(e.kind) &&
          ['人物', '怪物'].includes(patch.kind) &&
          Object.hasOwn(getPrepTools(m.system), patch.kind)
        )
          next.kind = patch.kind
        if (next.kind === '怪物' && typeof patch.templateOnly === 'boolean')
          next.templateOnly = patch.templateOnly
        if (losesData(e, next)) {
          warnings.push(e.name + ' 整理结果存在数值或正文缺失风险，已保留原稿')
          continue
        }
        Object.assign(e, next)
      }
    } catch (err) {
      signal.throwIfAborted()
      warnings.push(
        '最终整理失败，已保留原稿，可在 AI 二次整理重试：' +
          batch.map((x) => x.name).join('、') +
          ' · ' +
          String(err)
      )
    }
  }
  return normalizeSceneOrder(result)
}

/** Re-assign continuous global `order` to scenes after chunked parsing when missing or duplicated. */
export function normalizeSceneOrder(entries: Entry[]): Entry[] {
  const scenes = entries
    .map((entry, idx) => ({ entry, idx }))
    .filter(({ entry }) => entry.kind === '场景')
  if (!scenes.length) return entries
  const orders = scenes.map(({ entry }) => entry.order)
  const needsReset =
    orders.some((o) => typeof o !== 'number' || !Number.isFinite(o)) ||
    new Set(orders).size !== orders.length
  if (!needsReset) return entries
  const ordered = [...scenes].sort((a, b) => {
    const ap = a.entry.page ?? Number.POSITIVE_INFINITY
    const bp = b.entry.page ?? Number.POSITIVE_INFINITY
    if (ap !== bp) return ap - bp
    const ao = a.entry.order ?? Number.POSITIVE_INFINITY
    const bo = b.entry.order ?? Number.POSITIVE_INFINITY
    if (ao !== bo) return ao - bo
    return a.idx - b.idx
  })
  const nextOrder = new Map(ordered.map(({ entry }, i) => [entry.id, i + 1]))
  return entries.map((e) => (nextOrder.has(e.id) ? { ...e, order: nextOrder.get(e.id) } : e))
}

const SCENE_SKELETON_INSTRUCTION = [
  '本轮仅做「地点>场景>事件」三层骨架与关联整理，绝对不要删除、缩写或改写已有正文、数值与手写细节。',
  '1. 子地点用links(label=子地点位于)连向父地点。',
  '2. 每个场景用links(label=发生于)连向所属地点，并补充流程跳转branches。',
  '3. 每个事件用links(label=属于场景)连向所属场景，并填整数order（同时发生的并行事件使用相同order）。',
  '4. 将仅挂在地点或写在正文里的在场人物(在场)、怪物/遭遇(驻守/触发)、可互动物与宝藏(可互动)、线索(线索或秘密)、任务/规则(触发)与随机表(提及)补连到对应场景或事件。',
  '5. 仅输出links、branches、order与global等增量字段，不要重复已有边，不要编造无依据的关系。',
  '6. 贯穿多幕或全程的幕后暗线、倒计时、派系追捕等跨场景事件，设为global:true，无需强行绑死到单个场景或复制到多个场景。',
].join('\n')

/** Run an automatic, lossless scene-skeleton pass after initial extraction completes. */
export async function organizeScenes(
  m: Module,
  settings: Settings,
  entries: Entry[],
  status: (s: string) => void,
  signal: AbortSignal,
  warnings: string[]
): Promise<Entry[]> {
  if (!entries.some((e) => e.kind === '场景')) return normalizeSceneOrder(entries)
  status('第 6 步 · 自动整理场景骨架')
  try {
    const { changes, warnings: replyWarnings } = await reviewModule(
      bindSettings({ ...m, entries }, settings),
      SCENE_SKELETON_INSTRUCTION,
      '',
      signal
    )
    if (replyWarnings?.length) warnings.push(...replyWarnings.map((w) => '场景骨架 · ' + w))
    const byId = new Map(entries.map((e) => [e.id, e]))
    for (const c of changes) {
      const old = byId.get(c.id)
      if (!old) continue // Never inject unexpected new entries during automatic skeleton pass.
      const next: Entry = { ...old }
      if (typeof c.order === 'number' && Number.isFinite(c.order)) {
        next.order = c.order
      }
      if (typeof c.global === 'boolean') {
        next.global = c.global
      }
      for (const field of ['links', 'branches'] as const) {
        const incoming = c[field]
        if (!incoming?.length) continue
        const edges = [...(old[field] ?? [])]
        for (const edge of incoming) {
          if (!byId.has(edge.to) || edge.to === old.id) continue
          if (!edges.some((x) => x.to === edge.to && x.label === edge.label)) {
            edges.push(edge)
          }
        }
        next[field] = edges
      }
      byId.set(old.id, next)
    }
    return normalizeSceneOrder([...byId.values()])
  } catch (err) {
    if (signal.aborted) throw err
    warnings.push(
      '自动整理场景骨架未完成（已保留初提取结果）：' +
        (err instanceof Error ? err.message : String(err))
    )
    return normalizeSceneOrder(entries)
  }
}
export function collectTemplates(m: Module, entries: Entry[], warnings: string[]) {
  const templates = { ...m.templates }
  const key = (name: string) => name.replace(/[\s（）()]/g, '').toLowerCase()
  function aliases(name: string) {
    return new Set(
      [
        key(name),
        key(name.replace(/[\s（(]*[a-z][a-z '’-]*[）)]?$/i, '')),
        key(name.match(/[a-z][a-z '’-]*/i)?.[0] ?? ''),
      ].filter(Boolean)
    )
  }
  for (const e of entries) {
    if (!e.templateName || Object.hasOwn(templates, e.templateName)) continue
    const names = aliases(e.templateName)
    const matches = entries.filter(
      (x) =>
        x !== e &&
        x.bookId === e.bookId &&
        x.kind === '怪物' &&
        x.numbers &&
        (!x.secret || e.secret) &&
        [...aliases(x.name)].some((n) => names.has(n))
    )
    if (matches.length === 1) e.templateName = matches[0].name
    if (matches.length > 1) warnings.push(e.name + ' 引用的数据模板有多个候选，请核对')
  }
  const removed = new Set<string>()
  for (const source of entries) {
    if (source.kind !== '怪物' || !source.numbers) continue
    const users = entries.filter(
      (e) =>
        e !== source &&
        (!source.secret || e.secret) &&
        e.templateName &&
        key(e.templateName) === key(source.name) &&
        e.bookId === source.bookId
    )
    if (!users.length) continue
    if (
      entries.filter(
        (x) => x.kind === '怪物' && x.bookId === source.bookId && key(x.name) === key(source.name)
      ).length !== 1 ||
      (source.name in templates && templates[source.name] !== source.numbers)
    ) {
      warnings.push(source.name + ' 数据模板有歧义，保留独立条目')
      continue
    }
    templates[source.name] = source.numbers
    for (const e of users) {
      e.templateName = source.name
      e.sources = [...(e.sources ?? []), ...(source.sources ?? [])]
      e.pages = [
        ...new Set([
          ...(e.pages ?? []),
          ...(source.pages ?? []),
          ...(source.page ? [source.page] : []),
        ]),
      ]
    }
    const referenced = entries.some(
      (e) =>
        [...(e.links ?? []), ...(e.branches ?? [])].some((l) =>
          [source.id, source.name, '怪物:' + source.name, '怪物：' + source.name].includes(l.to)
        ) || e.facts?.some((f) => f.related?.some((n) => n === source.name || n === source.id))
    )
    if (
      source.templateOnly &&
      !referenced &&
      !source.links?.length &&
      !source.facts?.length &&
      !source.branches?.length &&
      !source.disclosure &&
      !source.characterId &&
      !source.goal &&
      !source.appearance &&
      !source.identity &&
      source.secret &&
      users.every((e) => e.secret)
    ) {
      for (const user of users)
        if (source.text && source.text !== source.name && !user.text.includes(source.text))
          user.text += '\n【' + source.name + '资料】\n' + source.text
      removed.add(source.id)
    } else {
      source.templateName = source.name
      source.numbers = ''
    }
  }
  return { templates, rows: entries.filter((x) => !removed.has(x.id)) }
}
