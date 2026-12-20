import type { Entry, Module, System } from './store'
import { compatible, project, cocChecks, type Card } from './sheet'

export function standard(m: Module, e: Entry) {
  const base =
    e.templateName && Object.hasOwn(m.templates ?? {}, e.templateName)
      ? m.templates?.[e.templateName]
      : ''
  return [base, e.numbers].filter(Boolean).join('\n')
}
export function cardData(system: System, c: Card) {
  if (c.schema_missing || !compatible(system, c.schema_ref)) throw Error('角色卡规则不可用')
  const { stats, items, sections } = project(c)
  delete sections.笔记
  if (system === 'coc')
    for (const check of cocChecks({ id: c.id, name: c.name, stats, items }, c))
      stats[check.name] = check.value
  const raw: Record<string, unknown> = { ...c.data, ...c.computed }
  const aliases: Record<string, string[]> =
    system === 'coc'
      ? {
          HP: ['hp_current', 'current_hp', 'hp', 'hp_max'],
          MP: ['mp_current', 'mp', 'mp_max'],
          SAN: ['sanity_current', 'sanity', 'sanity_start'],
          幸运: ['luck_current', 'luck'],
        }
      : {
          HP: ['hp_current', 'current_hp', 'hp', 'hp_max'],
          AC: ['armor_class', 'ac'],
          速度: ['speed', 'walk_speed'],
          临时HP: ['hp_temp', 'temp_hp'],
        }
  for (const [label, keys] of Object.entries(aliases)) {
    const val = keys
      .map((k) => raw[k])
      .find((x) => typeof x === 'number' || (typeof x === 'string' && x.trim()))
    if (val != null) sections[label] = String(val)
  }
  return [
    Object.entries(stats)
      .map(([k, v]) => k + ' ' + v)
      .join(' · '),
    ...Object.entries(sections).map(([k, v]) => k + '：' + v),
    items.length ? '装备：' + items.join('、') : '',
  ]
    .filter(Boolean)
    .join('\n')
}
export async function playEntries(m: Module, get: (id: string) => Promise<Card>) {
  const cache = new Map<string, Promise<Card>>()
  return Promise.all(
    m.entries.map(async (e) => {
      if (!['人物', '怪物'].includes(e.kind)) return e
      const { templateName, characterId, useCard, ...entry } = e
      if (!useCard) return { ...entry, templateName, numbers: standard(m, e) }
      if (!characterId) throw Error(e.name + ' 未选择角色卡')
      if (!cache.has(characterId)) cache.set(characterId, get(characterId))
      try {
        return { ...entry, numbers: cardData(m.system, await cache.get(characterId)!) }
      } catch {
        throw Error(e.name + ' 的角色卡读取失败，请重新关联或切换标准模板')
      }
    })
  )
}
