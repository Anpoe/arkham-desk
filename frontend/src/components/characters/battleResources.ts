import { entryRow } from './entryRows'

type Values = Record<string, unknown>

// Rules and existing counters predate these translations. Keep their identity
// independent of the label currently displayed by the catalog.
const previousNames = new Map([
  ['苏生伴兵', '再起伴兵'],
  ['亘古凶威', '古源蛮力'],
  ['幽冥形态', '影灵形态'],
  ['生命的假象', '拟态生命'],
  ['坟冢之力', '终焉之力'],
  ['死门哨卫', '死之门的哨卫'],
  ['工艺魔法', '修补匠的魔法'],
  ['无畏者', '无畏战甲'],
  ['地图魔法', '制图魔法'],
  ['墓冢哀嚎', '墓穴惊嚎'],
  ['缄守封护', '警卫封印'],
  ['化兽', '化形'],
  ['守御龙纹', '警戒龙纹'],
  ['高等守御龙纹', '高等警戒之纹'],
  ['高等招待龙纹', '高等招待之纹'],
  ['影界触碰', '影界之触'],
])

export function resourceKey(label: string) {
  return label.replace(/^[^·（(]+/u, (name) => previousNames.get(name) ?? name)
}

// Only include independently expendable abilities. Shared options use the parent pool.
const singleUse = new Set([
  '擒握触手',
  '觉醒魔典',
  '燃烧心火',
  '灵能侦察',
  '灵能涌动',
  '幽灵形态',
  '生机涌动',
  '千步之忆',
  '醉人表演',
  '惊骇之语',
  '低语光环',
  '阴暗学识',
  '锻造祝福',
  '梦境行者',
  '精魂图腾',
  '忠诚牧畜',
  '驱法复原',
  '注魔弹',
  '契灵伙伴',
  '契灵神威',
  '契灵复苏',
  '拟态生命',
  '裂分召唤',
  '死之尊主',
  '妙法化形',
  '魔法物品工艺师',
  '万能地图匣',
  '月光祝福',
  '神圣预知',
  '群体恢复',
  '巨灵贵胄',
  '凝冻之魂',
  '冰结恶灵',
  '咒火冠冕',
  '再起伴兵',
  '精纯苏生',
  '超能通灵',
  '司命神使',
  '古源蛮力',
  '死亡之声',
  '幽影之威',
  '影灵形态',
  '符文圣击',
  '消散',
  '符文精通',
  '四骑士之相',
  '神圣救赎',
  '透视过去',
  '王车易位',
  '变化宗师',
  '荣光圣焰',
  '崇高卫士',
  '悍不畏死',
  '永恒生命',
  '尘世壁垒',
  '精宸所与',
  '一字同心',
  '生死流转',
  '不移胜者',
  '众神眷恩',
  '统一言说',
  '咒剑诅咒',
  '咒缚幽灵',
  '混沌之潮',
  '驯服浪涌',
  '法术窃贼',
  '黑暗强运',
  '妖精仪态',
  '雾隐遁行',
  '幻影黑幕',
  '直坠噩梦',
  '熵光结界',
  '幻影化形',
  '天眼通',
  '自然恢复',
  '至圣光轮',
  '不灭哨卫',
  '上古斗士',
  '复仇天使',
  '恐惧之王',
  '现世传说',
  '魔能炮台',
  '活化表演',
  '造物表演',
  '炽烈回生',
  '灵能面纱',
  '撕裂心智',
  '念力宗师',
  '念力控物',
  '灵力跃动',
  '扭曲爆裂',
  '时械矩阵',
  '序列意识',
  '海渊传送',
  '瓶中小憩',
  '灼光复仇',
  '狂热威仪',
  '命极之手',
  '料敌机先',
  '神之狂暴',
  '威慑之姿',
  '不破威仪',
  '威仪作锦',
  '龙伴',
  '影之殉难',
  '奥法暂滞',
  '力场壁垒',
  '心灵低语',
  '惑心魔法',
  '斗转星移',
  '锐眼斗士',
  '龙之徒',
  '龙兽伙伴',
  '月之化身',
  '月之异象',
  '事件视界',
  '古龙姿',
  '龙兽吐息',
  '魔法使的克星',
  '以太漫步',
  '侦测传送门',
  '决斗大师',
  '幽灵漫步',
  '死亡之友',
  '灵魂投射',
  '死疽躯壳',
  '精魂集会',
  '问道精魂',
  '黑夜明目',
  '神赐痊愈',
  '终焉之力',
  '清风之灵',
])

const independentSpells = new Map([
  ['费尔伯格人魔法', ['侦测魔法', '易容术']],
  ['斯涅布力魔法', ['目盲术/耳聋术', '朦胧术', '易容术']],
  ['警戒龙纹', ['警报术', '法师护甲']],
  ['高等卓尔魔法', ['浮空术', '解除魔法']],
  ['木精灵魔法', ['大步奔行', '行动无踪']],
])

export function resources(sheet: Values, entries: Values) {
  const level = Number(sheet.level) || 1
  const revised = !!sheet.cn_revised
  const prof = Number(sheet.proficiency) || 2 + Math.floor((level - 1) / 4)
  const name = (v: unknown) => String(entryRow(null, v, sheet, entries)?.name || '')
  const klass = name(sheet.klass)
  const cha = Number(sheet.charisma_mod) || 0
  const charisma = Math.max(1, cha)
  const wisdom = Math.max(1, Number(sheet.wisdom_mod) || 1)
  const int = Math.max(1, Number(sheet.intelligence_mod) || 1)
  const list: [string, number][] = []
  if (/^(术士|sorcerer)$/i.test(klass) && level >= 2) list.push(['术法点', level])
  if (/^(武僧|monk)$/i.test(klass) && level >= 2) list.push([revised ? '专注点' : '气', level])
  if (/^(战士|fighter)$/i.test(klass)) {
    list.push(['回气', revised ? (level >= 10 ? 4 : level >= 4 ? 3 : 2) : 1])
    if (level >= 2) list.push(['动作如潮', level >= 17 ? 2 : 1])
    if (level >= 9) list.push(['不屈', level >= 17 ? 3 : level >= 13 ? 2 : 1])
  }
  if (/^(吟游诗人|bard)$/i.test(klass)) list.push(['诗人激励', charisma])
  if (/^(圣武士|paladin)$/i.test(klass)) {
    list.push(['圣疗池', level * 5])
    if (!revised) {
      if (1 + cha > 0) list.push(['神圣感知', 1 + cha])
      if (level >= 3) list.push(['引导神力', 1])
      if (level >= 14) list.push(['净化之触', charisma])
    } else {
      if (level >= 2) list.push(['圣武斩', 1])
      if (level >= 3) list.push(['引导神力（神圣感知）', level >= 11 ? 3 : 2])
      if (level >= 5) list.push(['信实坐骑', 1])
    }
  }
  if (/^(牧师|cleric)$/i.test(klass) && level >= 2)
    list.push(['引导神力', (level >= 18 ? 3 : level >= 6 ? 2 : 1) + (revised ? 1 : 0)])
  if (revised && /^(德鲁伊|druid)$/i.test(klass)) {
    if (level >= 5) list.push(['荒野复苏', 1])
    if (level >= 20) list.push(['大德鲁伊', 1])
  }
  if (/^(德鲁伊|druid)$/i.test(klass) && level >= 2 && (revised || level < 20))
    list.push(['荒野形态', revised && level >= 6 ? (level >= 17 ? 4 : 3) : 2])
  if (/^(野蛮人|barbarian)$/i.test(klass) && (revised || level < 20))
    list.push(['狂暴', level >= 17 ? 6 : level >= 12 ? 5 : level >= 6 ? 4 : level >= 3 ? 3 : 2])
  if (/^(游荡者|rogue)$/i.test(klass) && level >= 20) list.push(['幸运一击', 1])
  if (/^(游侠|ranger)$/i.test(klass) && revised) {
    list.push(['猎人印记', 2 + Math.floor((level - 1) / 4)])
    if (level >= 10) list.push(['不知疲倦', wisdom])
    if (level >= 14) list.push(['自然面纱', wisdom])
  }
  if (/^(法师|wizard)$/i.test(klass)) {
    list.push(['奥术回想', 1])
    if (level >= 20) list.push(['招牌法术 1', 1], ['招牌法术 2', 1])
  }
  if (/^(魔契师|邪术师|warlock)$/i.test(klass) && revised && level >= 2) list.push(['奇术回能', 1])
  if (/^(奇械师|artificer)$/i.test(klass) && level >= 7) {
    list.push(['灵光一闪', int])
    if (level >= 11) list.push(['储法物品', int * 2])
  }

  if (/^(魔契师|邪术师|warlock)$/i.test(klass)) {
    if (revised && level >= 9) list.push(['联络宗主', 1])
    for (let rank = 6; rank <= 9 && level >= rank * 2 - 1; rank++)
      list.push(['玄奥秘法（' + rank + '环）', 1])
    if (!revised && level >= 20) list.push(['魔能掌控', 1])
  }
  if (/^(牧师|cleric)$/i.test(klass) && level >= 10) list.push(['神圣干预', 1])
  if (revised) {
    if (/^(术士|sorcerer)$/i.test(klass)) {
      list.push(['先天术法', 2])
      if (level >= 5) list.push(['术法复苏', 1])
    }
    if (/^(武僧|monk)$/i.test(klass) && level >= 2) list.push(['运转周天', 1])
    if (/^(野蛮人|barbarian)$/i.test(klass) && level >= 15) list.push(['持久狂暴', 1])
  }

  // Use granted rows so subclass, optional and ancestry resources follow character choices.
  const pools = new Map(list)
  for (const field of [
    'features',
    'optional_features',
    'feats',
    'racial_traits',
    'species_traits',
  ]) {
    const items = sheet[field]
    if (!Array.isArray(items)) continue
    for (const item of items) {
      const row = entryRow(null, item, sheet, entries)
      if (!row?.name || Number(row.level) > level) continue
      const rawName = String(row.name).trim()
      const display = field.endsWith('_traits')
        ? rawName.replace(/^(天界启示|化形|化兽|精灵血系|邪魔遗赠)\s*[(（].*$/, '$1')
        : rawName
      const n = previousNames.get(display) ?? display
      const body = String(row.description || '').replace(/\s/g, '')
      const trait = field.endsWith('_traits')
      const feat = field === 'feats'
      const add = (cap = 1, label = display) => pools.set(label, cap)
      // Some older features share the revised name but are passive or spend another pool.
      if (
        /^(威慑之姿|料敌机先|斗转星移|分裂惑控|完美装甲|生杀予夺|神之勇者|影灵形态|石中精妙|光冕)$/.test(
          n
        ) &&
        (!revised || (body && !body.includes('长休')))
      )
        continue
      if (
        body &&
        /^(巨人之力|守护者|死亡之友|决斗大师|雾隐遁行)$/.test(n) &&
        !/长休|短休/.test(body)
      )
        continue
      const spells = independentSpells.get(n)
      if ((trait || feat) && spells) {
        for (const spell of spells) add(1, display + '·' + spell)
      } else if (feat && /^(幸运|幸运儿|Lucky)$/i.test(n)) add(revised ? prof : 3, '幸运点')
      else if (feat && revised && /^(巫师杀手|仪式施法者)$/.test(n)) add()
      else if (feat && n === '超魔导师') add(2, '超魔导师术法点')
      else if (feat && n === '战技专家') add(1, '战技专家卓越骰')
      else if (feat && /^(精类之触|影界之触|妖精触碰|影界触碰)$/.test(n)) {
        add(1, display + '（' + (/影/.test(n) ? '隐形术' : '迷踪步') + '）')
        add(1, display + '（1环）')
      } else if (
        feat &&
        /^(魔法学徒|Magic Initiate|心灵感应|妖精传送|奇械学徒|兽人狂怒|花开二度)$/i.test(n)
      )
        add()
      else if (
        trait &&
        /^(天界启示|光耀之魂|光辉焚化|死灵环绕|宝石之翼|色彩守护|金属吐息武器|大型形态|龙翼)$/.test(
          n
        )
      ) {
        if (level >= (n === '大型形态' || n === '龙翼' || /宝石|色彩|金属/.test(n) ? 5 : 3)) add()
      } else if (trait && n === '化形' && rawName !== display) add(prof)
      else if (trait && /^(吐息武器|Breath Weapon|石之坚韧|神隐步|妖精步伐|化形)$/i.test(n))
        add(body ? (/熟练加值/.test(body) ? prof : 1) : revised || n === '化形' ? prof : 1)
      else if (
        trait &&
        /^(激昂冲锋|石中精妙|巨人先祖|兔子跳|星光步|吸血啃咬|妖精赠礼|鸦后祝福)/.test(n)
      )
        add(prof, n.startsWith('巨人先祖') ? '巨人先祖' : n)
      else if (trait && /^(坚韧不屈|治愈之手|无畏|挽回颜面|龙吼|Relentless Endurance)$/i.test(n))
        add()
      else if (
        trait &&
        /^(地狱遗赠|卓尔魔法|仙灵魔法|灰矮人魔法|精灵血系|邪魔遗赠|树林之子)/.test(n)
      ) {
        if (level >= 3) add(1, n + '（3级）')
        if (level >= 5) add(1, n + '（5级）')
      } else if (trait && n === '动物强化') add(Math.max(1, Number(sheet.constitution_mod) || 1))
      else if (trait && /^(阴影塑形)$/.test(n)) {
        if (level >= 3) add()
      } else if (trait && n === '警卫封印') {
        add(1, '警报术')
        add(1, '法师护甲')
        if (level >= 3) add(1, '秘法锁')
      } else if (feat || trait) {
        if (/^(英姿焕发|卡牌占卜师|高等招待之纹|强效龙纹)$/.test(n)) add()
        else if (
          /^(大厨|高等警戒之纹|铸订成功|斯涅布力伪装|集众之运|天狗回想|往昔学识|艾泽里特涌动|暗影疾奔|嗜血)$/.test(
            n
          )
        )
          add(prof)
        else if (/^(巨人打击|云巨人之诡诈|霜巨人之狂怒|宝石龙赋礼|石巨人之敏锐)/.test(n))
          add(prof, n.startsWith('巨人打击') ? '巨人打击' : n)
        else if (
          /长休/.test(body) &&
          !/每个目标|每名生物|每次长休时选择|每个生物|每位生物/.test(body) &&
          /使用次数|再次使用|才能再|重获.*次数|无法再|不能再|施展.{0,22}一次|使用.{0,8}一次|恢复.{0,10}能力/.test(
            body
          )
        )
          add(/次数.{0,10}熟练加值|熟练加值.{0,6}次/.test(body) ? prof : 1)
      } else if (/^(卓越战技|Combat Superiority)$/i.test(n))
        add(level >= 15 ? 6 : level >= 7 ? 5 : 4, '卓越骰')
      else if (/^(灵能力量|Psionic Power)$/i.test(n)) {
        add(prof * 2, '灵能骰')
        if (!revised) add(1, '灵能骰恢复')
        if (body.includes('心灵低语')) add(1, '心灵低语')
      } else if (n === '魅影生物') {
        add(1, '野兽召唤术')
        add(1, '妖精召唤术')
      } else if (n === '化学专家') {
        add(1, '高等复原术')
        add(1, '医疗术')
      } else if (n === '实验性灵药') add(level >= 15 ? 3 : level >= 6 ? 2 : 1)
      else if (n === '剑歌' && body.includes('次数等于你的智力')) add(int)
      else if (n === '奥术守御') add(Math.max(1, level * 2 + (Number(sheet.intelligence_mod) || 0)))
      else if (n === '预兆') add(level >= 14 ? 3 : 2)
      else if (n === '治愈之光') add(level + 1)
      else if (n === '归复平衡') add(revised ? charisma : prof)
      else if (n === '时间变幻') add(2)
      else if (n === '龙翼' && revised) add()
      else if (n === '释放化身' || n === '回收潜能')
        add(Math.max(1, Number(sheet.constitution_mod) || 1))
      else if (n === '熟练探险家增效' && level >= 10 && body.includes('不知疲倦'))
        add(prof, '不知疲倦')
      else if (n === '原始意识' && !revised) {
        const spells = ['动物交谈', '野兽感官', '植物交谈', '生物定位术', '问道自然']
        ;[3, 5, 9, 13, 17].forEach((min, i) => {
          if (level >= min) add(1, spells[i])
        })
      } else if (n === '神之勇者') add(level >= 17 ? 7 : level >= 12 ? 6 : level >= 6 ? 5 : 4)
      else if (n === '混元体') add(revised ? wisdom : 1)
      else if (n === '引导神力：神力掌控')
        add(
          /牧师|cleric/i.test(klass)
            ? level >= 18
              ? 3
              : level >= 6
                ? 2
                : 1
            : level >= 15
              ? 3
              : level >= 7
                ? 2
                : 1,
          '神力掌控'
        )
      else if (/^(星图|宇宙预兆|自然面纱)$/.test(n)) add(revised ? wisdom : prof)
      else if (
        /^(月光飞步|死之门的哨卫|隐匿通途|寒心复仇|噬灵瘟疫|守望相助|狂信侍僧|火眼金睛|生杀予夺|战争祭司|守御闪光|风暴狂怒|坟墓之眼|猎手感知|雾行漫游|真菌感染|律法化身)$/.test(
          n
        ) ||
        (revised && (n === '恐惧伏击' || n === '光冕'))
      )
        add(wisdom)
      else if (/^(妖精步伐|元素叱喝|传播鼓舞|辉煌防御)$/.test(n) || (revised && n === '黑暗强运'))
        add(charisma)
      else if (
        /^(奥能震荡|瞬时静止|狂暴牵引|复原药剂|催眠仪态|分裂惑控|强力变化|修补匠的魔法|无畏战甲|完美装甲|制图魔法|嗜血|苏生师技艺)$/.test(
          n
        )
      )
        add(int)
      else if (n === '守护者' && body.includes('使用')) add(prof)
      else if (n === '思维具现') {
        add(prof, '思维具现施法')
        add()
      } else if (n === '灵能精通（1/日）')
        add(1 + [13, 15, 17].filter((min) => level >= min).length, '灵能精通')
      else if (n === '死亡缠绕') add(Math.max(1, cha + 1))
      else if (n === '夏之王庭的芬馥') add(level)
      else if (n === '坚定之印') add(Math.max(1, Number(sheet.strength_mod) || 1))
      else if (n === '守护战技') add(Math.max(1, Number(sheet.constitution_mod) || 1))
      else if (n === '奥术射击') add(2)
      else if (n === '斗战之魂') add(3)
      else if (
        /^(翻腾浪涌|剑歌|巨人之力|符文之盾|夙敌|感染之怒|狩猎之唤|魔法察觉|振奋魔法|勇气联结|午夜飞步|灼烧烈焰|墓穴惊嚎|深海触手|元素赐福|战栗形态|龙之息|龙翼翱翔|月之恩泽|完美联结|防护场|群逸逃散)$/.test(
          n
        )
      )
        add(prof)
      else if (singleUse.has(n)) add()
    }
  }
  return [...pools]
}
