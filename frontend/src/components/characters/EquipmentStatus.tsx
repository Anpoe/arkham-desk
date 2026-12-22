import { LuShieldCheck, LuEyeOff, LuSwords, LuTriangleAlert, LuFootprints } from 'react-icons/lu'
import './equipmentStatus.css'
import { equipmentAttacks } from './equipmentAttacks'
import type { ExprContext } from './expressions'

export function disadvantaged(sheet: ExprContext, name: string) {
  return (
    (name === 'skill_stealth' && !!sheet.cn_noisy) ||
    (!!sheet.cn_untrained &&
      [
        'strength_mod',
        'dexterity_mod',
        'strength_save',
        'dexterity_save',
        'initiative',
        'skill_athletics',
        'skill_stealth',
        'skill_acrobatics',
        'skill_sleight_of_hand',
      ].includes(name))
  )
}

export function equipmentSummary(sheet: ExprContext) {
  if (!('cn_body_count' in sheet)) return null
  const cells: React.ReactNode[] = []
  function add(Icon: typeof LuSwords, label: string, detail = '', warning = '', hint = '') {
    cells.push(
      <div
        className="gear-cell"
        key={cells.length}
        title={hint || undefined}
        tabIndex={hint ? 0 : undefined}
        aria-description={hint || undefined}
      >
        <Icon size={15} aria-hidden="true" />
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
        {warning && <b>{warning}</b>}
      </div>
    )
  }
  if(sheet.cn_mage_armor)add(LuShieldCheck,'法师护甲','13 + 敏捷调整值')
  if (sheet.cn_defense && Number(sheet.cn_body_count) > 0) add(LuShieldCheck, '防御', '穿着护甲，AC +1')
  if (Number(sheet.cn_body_count) > 1)
    add(LuTriangleAlert, '多件护甲', 'AC 取最高值', '请卸下多余护甲')
  if (sheet.cn_shield || sheet.shield)
    add(
      LuShieldCheck,
      '盾牌',
      'AC +' + String(sheet.cn_shield_ac || 2),
      '',
      sheet.cn_shield ? '在装备栏卸下盾牌' : '可在护甲等级栏取消持盾'
    )
  if (Number(sheet.cn_protection) > 0)
    add(LuShieldCheck, '魔法防护', 'AC、豁免 +' + sheet.cn_protection)
  if (Number(sheet.cn_bracers) > 0) add(LuShieldCheck, '防御护腕', 'AC +' + sheet.cn_bracers)
  if (sheet.cn_noisy)
    add(LuEyeOff, '隐匿劣势', '', '', '护甲使敏捷（隐匿）检定具有劣势，调整值不变')
  if (sheet.cn_slow) add(LuFootprints, '速度 −10 尺', '', '力量未达 ' + sheet.cn_required)
  if (sheet.cn_untrained)
    add(LuTriangleAlert, '防具未熟练', '', '力量和敏捷检定、豁免及相关攻击劣势，无法施法')
  for (const row of equipmentAttacks(sheet)) {
    if (row.traits) add(LuSwords, row.name!, row.traits, row.restriction)
  }
  return cells.length ? (
    <div className="gear-status" role="status">
      {cells}
    </div>
  ) : null
}
