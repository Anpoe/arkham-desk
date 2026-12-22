import { entryRow } from './entryRows'
import type { ExprContext } from './expressions'

import { gearKind } from './gearSpells'
import { baseDice, weaponRules, weaponProficiency } from './weaponRules'
const signed = (n: number) => (n >= 0 ? '+' + n : String(n))

export function equipmentAttacks(sheet: ExprContext | null): Record<string, string | undefined>[] {
  if (!sheet) return []
  const inventory = [
    ...(Array.isArray(sheet.equipment) ? sheet.equipment : []),
    ...(Array.isArray(sheet.magic_items) ? sheet.magic_items : []),
  ]
  const wielded = inventory.filter((item) => {
    const row = entryRow(null, item, sheet)
    return row?.equipped && Number(row.qty ?? 1) > 0 && gearKind(row) === 'weapon'
  })
  const training = String(sheet.weapon_proficiencies || sheet.weapon_training || '').split(
    /[、，,；;\s]+/
  )
  const str = Number(sheet.strength_mod)
  const dex = Number(sheet.dexterity_mod)
  const seen = new Set<string>()
  return inventory.flatMap((item) => {
    const row = entryRow(null, item, sheet)
    if (!row?.equipped || row.qty === 0 || row.qty === '0') return []
    const name = String(row.name || '').trim()
    if (gearKind(row) !== 'weapon') return []
    const damage = String(
      row.weapon_dice || row.damage || baseDice(String(row.weapon_base || name)) || ''
    ).trim()
    if (!name || !damage) return []
    const key = String(row._ref || name + '|' + damage)
    if (seen.has(key)) return []
    seen.add(key)
    const category = String(row.weapon_type || '')
    const rules = row.weapon_base
      ? weaponRules(String(row.weapon_base).trim())
      : (weaponRules(name, row._item_rules) ??
        (/^(简易|军用)(近战|远程)$/.test(category)
          ? {
              type: '',
              simple: category.startsWith('简易'),
              ranged: category.endsWith('远程'),
              properties: String(row.properties || '').split(/[、，, ]/),
              alternate: '',
            }
          : undefined))
    const type = rules?.type
    const notes = String(row.mastery || '')
    if (!rules || ![str, dex, sheet.proficiency].every(Number.isFinite))
      return [
        {
          name,
          bonus: '—',
          damage,
          notes,
          hint: rules ? '缺少属性或熟练加值' : '请在装备编辑中选择基础武器或武器类型',
        },
      ]
    const source = (row._item_rules || {}) as Record<string, unknown>
    const base = String(row.weapon_base || source.baseItem || name).split('|')[0]
    const active = !source.requiresAttunement || !!row.attuned
    const enchantment = (key: string) =>
      active && Number.isFinite(Number(source[key] ?? source.bonusWeapon))
        ? Number(source[key] ?? source.bonusWeapon)
        : 0
    const attackBonus =
      (sheet.cn_archery && rules.ranged ? 2 : 0) +
      enchantment('bonusWeaponAttack') +
      (active ? Number(row.extra_hit) || 0 : 0) +
      (Number(sheet.cn_effect_attack) || 0)

    const proficient = training.some(
      (p) =>
        p === name ||
        weaponProficiency(p) === weaponProficiency(base) ||
        (rules.simple
          ? /^(简易|简单)(武器)?$/.test(p)
          : /^(军用|军用类)(武器)?$/.test(p) ||
            (p.includes('军用') &&
              ((p.includes('轻型') && rules.properties.includes('轻型')) ||
                (p.includes('灵巧') && rules.properties.includes('灵巧')))))
    )
    const useDex = rules.properties.includes('灵巧') ? dex > str : rules.ranged
    const mod = useDex ? dex : str
    const duel =
      sheet.cn_dueling &&
      wielded.length === 1 &&
      !rules.ranged &&
      !rules.properties.includes('双手')
        ? 2
        : 0
    const damageMod =
      mod + duel + enchantment('bonusWeaponDamage') + (active ? Number(row.extra_damage) || 0 : 0)
    const prof = proficient ? Number(sheet.proficiency) : 0
    const linked = 'cn_body_count' in sheet
    const revised = !!sheet.cn_revised
    const blocked = linked && rules.properties.includes('双手') && (sheet.shield || sheet.cn_shield)
    const disadvantage =
      linked &&
      (sheet.cn_untrained ||
        (rules.properties.includes('重型') &&
          (revised
            ? Number(rules.ranged ? sheet.dexterity_score : sheet.strength_score) < 13
            : /小型|微型|small|tiny/i.test(String(sheet.size)))))
    const traits = linked
      ? [
          rules.properties.includes('触及') && '触及 10 尺',
          rules.properties.includes('双手') && '双手',
          rules.properties.includes('重型') && '重型',
        ]
          .filter(Boolean)
          .join(' · ')
      : ''
    const bonus = (n: number) =>
      signed(mod + prof + attackBonus + n) + (disadvantage ? ' 劣势' : '')
    const simpleDamage = /^\d+(?:d\d+)?$/i.test(damage)
    const rows = [
      {
        name,
        traits,
        restriction: blocked ? '持盾时无法攻击' : disadvantage ? '攻击劣势' : '',
        bonus: blocked ? '—' : bonus(0),
        damage: blocked
          ? '需卸盾'
          : !simpleDamage
            ? damage
            : damage + (damageMod ? signed(damageMod) : '') + ' ' + type,
        notes: active ? notes : '未同调，未计魔法加值',
        hint:
          (useDex ? '敏捷' : '力量') +
          signed(mod) +
          (duel ? '，对决伤害 +2' : '') +
          (attackBonus ? '，额外加值' + signed(attackBonus) : '') +
          (proficient ? '，熟练' + signed(prof) : '，未计熟练加值'),
      },
    ]
    if (!simpleDamage) return rows
    if (
      linked &&
      !blocked &&
      sheet.cn_gwm &&
      (revised || proficient) &&
      rules.properties.includes('重型') &&
      (revised || !rules.ranged)
    ) {
      rows.push({
        ...rows[0],
        name: name + ' · 巨武器大师',
        traits: '',
        bonus: bonus(revised ? 0 : -5),
        damage:
          damage + signed(damageMod + (revised ? Number(sheet.proficiency) : 10)) + ' ' + type,
        hint: revised
          ? '自己回合以攻击动作命中时，额外造成熟练加值的伤害'
          : '可选攻击，命中 −5，伤害 +10',
      })
    }
    if (
      linked &&
      !blocked &&
      sheet.cn_polearm &&
      (revised
        ? ['长棍', '矛'].includes(base) ||
          (rules.properties.includes('重型') && rules.properties.includes('触及'))
        : ['长柄刀', '长戟', '长棍', '矛'].includes(base))
    ) {
      rows.push({
        ...rows[0],
        name: name + ' · 柄击',
        traits: '',
        damage: '1d4' + (damageMod ? signed(damageMod) : '') + ' 钝击',
        hint: '仅用该武器执行攻击动作后，可用附赠动作柄击',
      })
    }
    if (linked && rules.alternate && !sheet.shield && !sheet.cn_shield) {
      rows.push({
        ...rows[0],
        name: name + ' · 双手',
        traits: '',
        damage: rules.alternate + (damageMod - duel ? signed(damageMod - duel) : '') + ' ' + type,
        hint: '双手近战使用两用伤害骰',
      })
    }
    return rows
  })
}
