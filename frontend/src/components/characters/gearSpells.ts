import { entryRow } from './entryRows'
import type { ContentRefValue } from './ContentBrowser'
import { weaponRules } from './weaponRules'
type Row = Record<string, unknown>
export function gearKind(row: Row) {
  const kind = String(row.item_type || row.pick_kind || row.category || '')
  if (
    /^(弹药|药水|药剂|卷轴|食物|工具|坐骑|载具|冒险用品|其他用品|宝石|其他|钱币|容器)$/.test(kind)
  )
    return null
  if (
    /^(护甲|防具|护甲与盾牌|盾牌|轻甲|中甲|重甲|装备|戒指|奇物|其他奇物|项链与护符|靴鞋|手套与护腕|头饰|衣物|衣物与披风|施法法器|魔杖|权杖|魔法道具)$/.test(
      kind
    ) ||
    row.armor_kind ||
    row.armor_class
  )
    return 'gear'
  if (
    /^(武器|近战|远程|法杖|武器与弹药)$/.test(kind) ||
    row.weapon_base ||
    row.damage ||
    row.weapon_type ||
    weaponRules(String(row.name), row._item_rules)
  )
    return 'weapon'
  return null
}
export const summonKeys = [
  'item_spell_creature',
  'item_spell_hp',
  'item_spell_ac',
  'item_spell_speed',
  'item_spell_hit',
  'item_spell_damage',
  'item_spell_stats',
] as const
export type Summon = Partial<Record<(typeof summonKeys)[number], string>>
export function summonLine(row: Row) {
  return [
    row.item_spell_ac && 'AC ' + row.item_spell_ac,
    row.item_spell_speed && '速度 ' + row.item_spell_speed,
    row.item_spell_hit && '命中 ' + row.item_spell_hit,
    row.item_spell_damage,
  ]
    .filter(Boolean)
    .join(' · ')
}
export function grantDetail(per: Row) {
  const info = per.item_spell_summon
    ? [
        '召唤物 · ' + String(per.item_spell_creature || ''),
        per.item_spell_hp && '生命值 ' + per.item_spell_hp,
        summonLine(per),
        per.item_spell_stats,
      ]
        .filter(Boolean)
        .join('\n')
    : ''
  return [per.item_spell_description, info].filter(Boolean).join('\n\n')
}
export function gearSpells(sheet: Row, entries: Row) {
  return ['equipment', 'magic_items'].flatMap((list) => {
    const rows: ContentRefValue[] = Array.isArray(sheet[list]) ? sheet[list] : []
    return rows.flatMap((item, index) => {
      const row = entryRow(null, item, sheet, entries)
      if (
        !row?.item_spell ||
        !row.equipped ||
        Number(row.qty ?? 1) <= 0 ||
        (row.needs_attunement && !row.attuned) ||
        !gearKind(row)
      )
        return []
      return [
        {
          _inline: true,
          gearSource: String(row.name),
          gearList: list,
          gearIndex: index,
          name: String(row.item_spell),
          level: Number(row.item_spell_level || 0),
          duration: String(row.item_spell_duration || ''),
          casting_time: String(row.item_spell_time || ''),
          range: String(row.item_spell_range || ''),
          description: grantDetail(row),
          summon:
            row.item_spell_summon && row.item_spell_creature
              ? Object.fromEntries(summonKeys.map((k) => [k, String(row[k] ?? '')]))
              : undefined,
          concentration: !!row.item_spell_focus,
          _per: { concentrating: !!row.item_spell_active },
        },
      ]
    })
  })
}
export function setGearFocus(
  sheet: Row,
  change: (name: string, value: unknown) => void,
  selected?: ContentRefValue
) {
  for (const key of ['equipment', 'magic_items']) {
    const rows: ContentRefValue[] = Array.isArray(sheet[key]) ? sheet[key] : []
    let changed = false
    const next = rows.map((row, i) => {
      const active = selected?.gearList === key && selected.gearIndex === i
      if (!!row._per?.item_spell_active === active) return row
      changed = true
      return { ...row, _per: { ...row._per, item_spell_active: active } }
    })
    if (changed) change(key, next)
  }
}
