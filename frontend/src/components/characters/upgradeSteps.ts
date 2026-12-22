type Values = Record<string, unknown>
export function entry(row: unknown, entries: Values): Values {
  const value = row as Values | undefined
  return (entries[String(value?._ref)] as Values) ?? value ?? {}
}

export function progression(source: Values, level: number) {
  if (!source.progression_20 && source.source_book === '魔兽世界') {
    const lines = String(source.description || '').split(/\r?\n/)
    const row = lines.find((line) => line.startsWith('| ' + level + ' |'))
    if (row) return row.split('|')[2]?.trim() || ''
    return lines
      .filter((line) => line.startsWith(level + '级：'))
      .map((line) => line.split('：')[1].split(' · ')[0])
      .join('、')
  }
  const lines = String(source['progression_' + level] ?? '').split(/[；;\n]/)
  return lines
    .filter((line) => new RegExp('^\\s*' + level + '\\s*级').test(line))
    .map((line) => line.replace(/^\s*\d+\s*级\s*·?\s*/, ''))
    .join('、')
}

const increases = [
  'strength',
  'dexterity',
  'constitution',
  'intelligence',
  'wisdom',
  'charisma',
].map((x) => x + '_asi')
export function upgradeSteps(
  klass: Values,
  sub: Values,
  from: number,
  to: number,
  modern: boolean
) {
  const steps: {
    id: string
    level: number
    fields: string[]
    source?: string
    family?: string
    amount?: number
    group?: FeatureChoice
  }[] = [{ id: 'health', level: to, fields: ['hp_max', 'hp_current'] }]
  const name = rulesClass(klass)
  const subclassLevel =
    Number(klass.subclass_level) ||
    (/秘术师/.test(name)
      ? 1
      : modern
        ? 3
        : /牧师|魔契师|术士|cleric|warlock|sorcerer/i.test(name)
          ? 1
          : /法师|德鲁伊|wizard|druid/i.test(name)
            ? 2
            : 3)
  if (klass.name && !sub.name && to >= subclassLevel && !/协力者|sidekick/i.test(name))
    steps.push({ id: 'subclass', level: subclassLevel, fields: ['subclass'] })
  for (let level = from + 1; level <= to; level++) {
    const features = progression(klass, level) + ' ' + progression(sub, level)
    const add = (id: string, ...fields: string[]) => steps.push({ id, level, fields })
    const choice = features
      .split(/[、 ]/)
      .filter((x) =>
        /替换|仿制魔法物品|灵术|战斗风格|超魔法|魔能祈唤|魔契恩泽|灌注|战技|荒野形态|武器精通|魔法秘密|魔法奥秘|玄奥秘法|受祝击|签名法术|格斗风格|秘法奥秘|秘奥法|法术精通|招牌法术|原初职能|圣职|选择|选项/i.test(
          x
        )
      )
    if (/魔契师|warlock/i.test(name) && [2, 5, 7, 9, 12, 15, 18].includes(level))
      choice.push('魔能祈唤')
    if (/^术士$|sorcerer/i.test(name) && [modern ? 2 : 3, 10, 17].includes(level))
      choice.push('超魔法')
    if (/奇械师|artificer/i.test(name) && [2, 6, 10, 14, 18].includes(level))
      choice.push(modern ? '仿制魔法物品' : '已知注法')
    const specialization = String(sub.name || '')
    if ((name === '圣武士' || name === '游侠' || name === '恶魔猎手') && level === 2)
      choice.push('战斗风格')
    if (specialization === '战斗大师' && [3, 7, 10, 15].includes(level)) choice.push('战技')
    if (specialization === '魔射手' && [3, 7, 10, 15, 18].includes(level)) choice.push('奥术射击')
    if (specialization === '四象宗' && [3, 6, 11, 17].includes(level)) choice.push('法门')
    if (specialization === '符文骑士' && [3, 7, 10, 15].includes(level)) choice.push('符文')
    if (specialization === '战斗大师' && ![3, 7, 10, 15].includes(level)) {
      // Improved Combat Superiority changes a die, not the number of maneuvers.
      for (let i = choice.length - 1; i >= 0; i--)
        if (choice[i].includes('战技')) choice.splice(i, 1)
    }
    const family = optionFamily(name, choice.join('、'), modern)
    const amount = choiceCount(family, level, modern)
    if (/传奇恩惠|epic boon/i.test(features)) add('boon', 'feats', ...increases)
    else if (
      /属性值?提升|ability score improvement/i.test(features) ||
      (!klass.progression_20 &&
        klass.source_book !== '魔兽世界' &&
        ([4, 8, 12, 16, 19].includes(level) ||
          (level === 6 && /战士|fighter/i.test(name)) ||
          (level === 10 && /战士|游荡者|fighter|rogue/i.test(name))))
    )
      add(modern && level === 19 ? 'boon' : 'ability', 'feats', ...increases)
    if (
      /专精|学者|原初学识|熟练探险家|expertise|知识祝福|魔箭学识|广博学识|自然侍僧|隐士研究|战歌训练|骑士礼节|生存专家|增加宿敌|龙族赠礼|战争学徒|行业工具|工具熟练|力量圣徒|巨灵流光|惑心善言|剑圣之途|亡者余声/i.test(
        features
      )
    )
      add(
        'skills',
        'skill_profs',
        'skill_expertise',
        'languages',
        ...(/战争学徒|行业工具|工具熟练|剑圣之途|亡者余声/.test(features) ? ['tool_training'] : [])
      )
    if (choice.length) {
      const existing = family && steps.find((s) => s.family === family)
      if (existing) {
        existing.amount = (existing.amount || 0) + amount
        continue
      }
      steps.push({
        id: 'options',
        amount,
        level,
        fields: [],
        family,
        source:
          family === 'MM'
            ? '超魔法'
            : family === 'MV:B'
              ? '战技'
              : family === 'AS'
                ? '奥术射击'
                : family === 'EI'
                  ? '魔能祈唤'
                  : [...new Set(choice)].join('、'),
      })
    }
  }
  if (
    (klass.spellcasting && to >= Number(klass.caster_from_level || 1)) ||
    sub.spellcasting ||
    /施法|契约魔法/.test(String(sub['progression_' + to]))
  )
    steps.push({
      id: /^(法师|wizard)$/i.test(name) ? 'wizard' : 'spells',
      level: to,
      fields: ['spells'],
    })
  return steps
}

function optionFamily(name: string, source: string, modern: boolean) {
  if (/战斗风格|格斗风格/.test(source)) {
    const styles: Record<string, string> = {
      圣武士: 'FS:P',
      战士: 'FS:F',
      游侠: 'FS:R',
      吟游诗人: 'FS:B',
      恶魔猎手: 'FS:R',
    }
    return styles[name]
  }
  if (/超魔法/.test(source)) return 'MM'
  if (/魔能祈唤/.test(source)) return 'EI'
  if (/魔契恩泽/.test(source)) return 'PB'
  if (/灌注|已知注法/.test(source) && !modern) return 'AI'
  if (/奥术射击/.test(source)) return 'AS'
  if (/法门/.test(source)) return 'ED'
  if (/符文/.test(source)) return 'RN'
  if (/战技/.test(source)) return 'MV:B'
}

function choiceCount(family: string | undefined, level: number, modern: boolean) {
  switch (family) {
    case 'MM':
      return modern || level === 3 ? 2 : 1
    case 'MV:B':
      return level === 3 ? 3 : 2
    case 'AI':
      return level === 2 ? 4 : 2
    case 'EI':
      return level === 2 || (modern && level === 5) ? 2 : 1
    case 'RN':
    case 'AS':
      return level === 3 ? 2 : 1
    default:
      return 1
  }
}
export interface FeatureChoice {
  amount?: number
  flexible?: boolean
  owner?: boolean
  key: string
  title: string
  level: number
  options: Record<string, string[]>
}
export function featureGroups(data: Values): FeatureChoice[] {
  const groups = (data._automatic_grants as Values)?.feature_choices
  return Array.isArray(groups) ? groups : []
}

export function rulesClass(klass: Values) {
  const name = String(klass.name || '')
  if (klass.source_book !== '魔兽世界') return name
  const aliases: Record<string, string> = {
    唤魔师: '术士',
    术士: '魔契师',
    猎人: '游侠',
    圣骑士: '圣武士',
    潜行者: '游荡者',
    萨满祭司: '野蛮人',
  }
  return aliases[name] || name
}

export function chosen(group: FeatureChoice, data: Values): string[] {
  const value = (data._feature_choices as Values)?.[group.key]
  const selected = Array.isArray(value) ? value : [value]
  return selected.filter(
    (item): item is string => typeof item === 'string' && Object.hasOwn(group.options, item)
  )
}
export function complete(group: FeatureChoice, data: Values) {
  const size = chosen(group, data).length
  return group.flexible ? size >= (group.amount || 1) : size === (group.amount || 1)
}
