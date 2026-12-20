// The local Chinese packs store dice but omit these D&D game properties.
const simple = new Set(
  '短棒 匕首 巨棒 手斧 标枪 轻锤 硬头锤 长棍 镰刀 矛 轻弩 飞镖 短弓 投石索 法杖 木质法杖'.split(' ')
)
const ranged = new Set('轻弩 飞镖 短弓 投石索 吹箭筒 手弩 重弩 长弓'.split(' '))
const finesse = new Set('匕首 飞镖 刺剑 弯刀 短剑 鞭子'.split(' '))
const light = new Set('短棒 匕首 手斧 轻锤 镰刀 弯刀 短剑 手弩'.split(' '))
const types = new Map<string, string>()
for (const [type, names] of Object.entries({
  钝击: '短棒 巨棒 轻锤 硬头锤 长棍 投石索 链枷 巨锤 战锤 法杖 木质法杖',
  穿刺: '匕首 标枪 矛 轻弩 飞镖 短弓 骑枪 钉头锤 长矛 刺剑 短剑 三叉戟 战镐 吹箭筒 手弩 重弩 长弓',
  挥砍: '手斧 镰刀 战斧 长柄刀 巨斧 巨剑 长戟 长剑 弯刀 鞭子',
}))
  for (const name of names.split(' ')) types.set(name, type)

// Different catalog entries can share the same weapon proficiency.
export function weaponProficiency(name: string) {
  return ['法杖', '木质法杖', 'quarterstaff'].includes(name) ? '长棍' : name
}

export const weaponBases = Array.from(types.keys()).sort((a, b) => a.localeCompare(b, 'zh-CN'))
export function baseDice(name: string) {
  const dice: Record<string, string> = {
    '1d4': '短棒 匕首 轻锤 镰刀 飞镖 投石索 鞭子',
    '1d6': '手斧 标枪 硬头锤 长棍 矛 短弓 短剑 弯刀 三叉戟 手弩 法杖 木质法杖',
    '1d8': '巨棒 轻弩 链枷 战锤 战斧 刺剑 长剑 长弓',
    '1d10': '长柄刀 长戟 长矛 重弩',
    '1d12': '巨斧 骑枪',
    '2d6': '巨剑 巨锤',
    '1': '吹箭筒',
  }
  return Object.keys(dice).find((k) => dice[k].split(' ').includes(name))
}

const heavy = new Set('长柄刀 巨斧 巨剑 长戟 巨锤 长矛 重弩 长弓'.split(' '))
const twoHanded = new Set([...heavy, '巨棒', '轻弩', '短弓'])
const reach = new Set('长柄刀 长戟 骑枪 长矛 鞭子'.split(' '))

export const explanations: Record<string, string> = {
  重型: '小型或微型角色使用这种武器时，攻击检定具有劣势。',
  触及: '用它攻击或判定借机攻击范围时，触及增加 5 尺。',
  双手: '攻击时需要双手，仅携带或握持时可用一只手。',
  灵巧: '可选力量或敏捷，命中和伤害使用同一属性。',
  轻型: '轻型近战武器可用于双武器战斗。',
  投掷: '可投出进行远程攻击，近战武器沿用其近战攻击属性。',
  两用: '单手使用基础伤害骰，双手近战使用括号内的伤害骰。',
  弹药: '每次攻击消耗一份弹药。单手武器装填时还需空出另一只手。',
  装填: '每次动作、附赠动作或反应最多发射一次，即使能进行多次攻击。',
}
const versatile: Record<string, string> = {
  战斧: '1d10',
  长剑: '1d10',
  战锤: '1d10',
  长棍: '1d8',
  矛: '1d8',
  三叉戟: '1d8',
}
const ranges: Record<string, string> = {
  匕首: '20/60',
  手斧: '20/60',
  标枪: '30/120',
  轻锤: '20/60',
  矛: '20/60',
  三叉戟: '20/60',
  飞镖: '20/60',
  轻弩: '80/320',
  短弓: '80/320',
  投石索: '30/120',
  吹箭筒: '25/100',
  手弩: '30/120',
  重弩: '100/400',
  长弓: '150/600',
}
const damageTypes: Record<string, string> = {
  B: '钝击',
  P: '穿刺',
  S: '挥砍',
  F: '火焰',
  C: '冷冻',
  L: '闪电',
  A: '强酸',
  N: '黯蚀',
  R: '光耀',
  O: '力场',
  I: '毒素',
  Y: '心灵',
  T: '雷鸣',
}
const tags: Record<string, string> = {
  H: '重型',
  R: '触及',
  '2H': '双手',
  F: '灵巧',
  L: '轻型',
  T: '投掷',
  A: '弹药',
  AF: '弹药',
  LD: '装填',
  V: '两用',
}
export function weaponRules(name: string, metadata?: unknown) {
  if (metadata && typeof metadata === 'object') {
    const raw = metadata as Record<string, unknown>
    const kind = String(raw.type).split('|')[0]
    const damage = damageTypes[String(raw.dmgType)]
    if (
      damage &&
      ['M', 'R'].includes(kind) &&
      ['simple', 'martial'].includes(String(raw.weaponCategory))
    ) {
      const isSimple = raw.weaponCategory === 'simple'
      const isRanged = kind === 'R'
      const properties = Array.isArray(raw.property)
        ? raw.property.map((v) => tags[String(v).split('|')[0]]).filter(Boolean)
        : []
      return {
        type: damage,
        properties,
        simple: isSimple,
        ranged: isRanged,
        category: (isSimple ? '简易' : '军用') + (isRanged ? '远程' : '近战'),
        range: String(raw.range || ''),
        alternate: String(raw.dmg2 || ''),
      }
    }
  }
  const type = types.get(name)
  if (!type) return
  const ammo = ranged.has(name) && name !== '飞镖'
  const properties = [
    heavy.has(name) && '重型',
    reach.has(name) && '触及',
    twoHanded.has(name) && '双手',
    finesse.has(name) && '灵巧',
    light.has(name) && '轻型',
    ranges[name] && (ammo ? '弹药' : '投掷'),
    ['轻弩', '手弩', '重弩', '吹箭筒'].includes(name) && '装填',
    versatile[name] && '两用',
  ].filter((x): x is string => !!x)
  return {
    type,
    properties,
    simple: simple.has(name),
    ranged: ranged.has(name),
    category: (simple.has(name) ? '简易' : '军用') + (ranged.has(name) ? '远程' : '近战'),
    range: ranges[name],
    alternate: versatile[name],
  }
}
