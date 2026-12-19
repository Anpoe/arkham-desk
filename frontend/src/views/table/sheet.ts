export const skills: Record<string, string> = {
  sk_accounting: '会计',
  sk_anthropology: '人类学',
  sk_appraise: '估价',
  sk_archaeology: '考古学',
  sk_charm: '魅惑',
  sk_climb: '攀爬',
  sk_computer_use: '计算机使用',
  sk_credit_rating: '信用评级',
  sk_cthulhu_mythos: '克苏鲁神话',
  sk_disguise: '乔装',
  sk_dodge: '闪避',
  sk_drive_auto: '汽车驾驶',
  sk_electrical_repair: '电气维修',
  sk_electronics: '电子学',
  sk_fast_talk: '话术',
  sk_fighting_brawl: '格斗（斗殴）',
  sk_firearms_handgun: '射击（手枪）',
  sk_firearms_rifle_shotgun: '射击（步枪／霰弹枪）',
  sk_first_aid: '急救',
  sk_history: '历史',
  sk_intimidate: '恐吓',
  sk_jump: '跳跃',
  sk_language_own: '母语',
  sk_law: '法律',
  sk_library_use: '图书馆使用',
  sk_listen: '聆听',
  sk_locksmith: '锁匠',
  sk_mechanical_repair: '机械维修',
  sk_medicine: '医学',
  sk_natural_world: '博物学',
  sk_navigate: '导航',
  sk_occult: '神秘学',
  sk_operate_heavy_machinery: '操作重型机械',
  sk_persuade: '说服',
  sk_psychoanalysis: '精神分析',
  sk_psychology: '心理学',
  sk_ride: '骑术',
  sk_sleight_of_hand: '妙手',
  sk_spot_hidden: '侦查',
  sk_stealth: '隐匿',
  sk_survival: '生存',
  sk_swim: '游泳',
  sk_throw: '投掷',
  sk_track: '追踪',
}
import type { Schema } from '../../api'
import type { Actor, System } from './store'
export type Card = Schema<'CharacterDetail'>
export function cocChecks(actor: Actor, card?: Card) {
  const checks = Object.entries(skills)
    .filter(([key, name]) => key.startsWith('sk_') && Number.isFinite(actor.stats[name]))
    .map(([id, name]) => ({ id, name, value: actor.stats[name] }))
  const data = { ...card?.data, ...card?.computed }
  const groups = {
    art_craft: '艺术与手艺',
    science: '科学',
    language_other: '外语',
    fighting_other: '格斗',
    firearms_other: '射击',
    pilot: '驾驶',
    other_skill: '',
  }
  for (const [key, label] of Object.entries(data)) {
    if (!key.endsWith('_name') || typeof label !== 'string' || !label.trim()) continue
    const id = key.slice(0, -5)
    const group = id.replace(/_\d+$/, '')
    const value = data[id]
    if (!Object.hasOwn(groups, group) || typeof value !== 'number' || !Number.isFinite(value))
      continue
    const prefix = groups[group as keyof typeof groups]
    checks.push({ id, name: prefix ? `${prefix}（${label.trim()}）` : label.trim(), value })
  }
  return checks.sort((a, b) => b.value - a.value)
}
export function compatible(system: System, ref: string) {
  if (/cthulhu|^coc/i.test(ref)) return system === 'coc'
  if (/^dnd|dungeons/i.test(ref)) return system === 'dnd'
  return true
}
Object.assign(skills, {
  skill_acrobatics: '杂技',
  skill_animal_handling: '驯兽',
  skill_arcana: '奥秘',
  skill_athletics: '运动',
  skill_deception: '欺瞒',
  skill_history: '历史',
  skill_insight: '洞悉',
  skill_intimidation: '威吓',
  skill_investigation: '调查',
  skill_medicine: '医药',
  skill_nature: '自然',
  skill_perception: '察觉',
  skill_performance: '表演',
  skill_persuasion: '游说',
  skill_religion: '宗教',
  skill_sleight_of_hand: '巧手',
  skill_stealth: '隐匿',
  skill_survival: '求生',
})
const abilities: Record<string, string> = {
  strength: '力量',
  dexterity: '敏捷',
  constitution: '体质',
  intelligence: '智力',
  wisdom: '感知',
  charisma: '魅力',
  appearance: '外貌',
  power: '意志',
  education: '教育',
  size: '体型',
}
export function project(c: Card) {
  const d: Record<string, unknown> = { ...c.data, ...c.computed }
  const stats: Actor['stats'] = {}
  const labels = {
    ...skills,
    level: '等级',
    proficiency: '熟练加值',
    passive_perception: '被动察觉',
    spell_save_dc: '法术豁免DC',
    move: '移动力',
    hp_max: 'HP上限',
    mp_max: 'MP上限',
    sanity_max: 'SAN上限',
    build: '体格',
  }
  for (const [key, label] of Object.entries({ ...labels, ...abilities })) {
    const val = key in abilities ? (d[key + '_score'] ?? d[key]) : d[key]
    if (typeof val === 'number') stats[label] = val
    for (const [suffix, tag] of [
      ['_mod', '调整值'],
      ['_save', '豁免'],
    ]) {
      const n = d[key + suffix]
      if (typeof n === 'number') stats[label + tag] = n
    }
  }
  function display(v: unknown): string {
    if (typeof v === 'string') return v
    if (Array.isArray(v)) return v.map(display).filter(Boolean).join('、')
    if (!v || typeof v !== 'object') return ''
    const obj = v as { name?: string; _ref?: string; _per?: { qty?: number } }
    const entry = c.entries?.[obj._ref ?? ''] as { name?: string } | undefined
    const name = obj.name || entry?.name || ''
    return name && (obj._per?.qty ?? 0) > 1 ? name + ' × ' + obj._per?.qty : name
  }
  const persona = [
    'occupation',
    'race',
    'subrace',
    'klass',
    'subclass',
    'background',
    'alignment',
    'personal_description',
    'traits',
    'personality_traits',
    'ideals',
    'bonds',
    'flaws',
    'ideology',
    'significant_people',
    'meaningful_locations',
    'treasured_possessions',
    'phobias',
    'injuries',
    'my_story',
    'class',
    'personality',
    'backstory',
  ]
    .map((k) => display(d[k]))
    .filter(Boolean)
    .join('\n')
  const items = ['gear', 'weapons', 'equipment', 'magic_items', 'inventory', 'items']
    .flatMap((k) => (Array.isArray(d[k]) ? d[k].map(display) : display(d[k]).split('\n')))
    .filter(Boolean)
  const sections: Record<string, string> = {}
  for (const [k, label] of Object.entries({
    spells: '法术',
    features: '职业特性',
    racial_traits: '种族特性',
    feats: '专长',
    languages: '语言',
    attacks: '攻击',
    weapons: '武器',
    damage_bonus: '伤害加值',
    notes: '笔记',
  })) {
    const value = display(d[k])
    if (value) sections[label] = value
  }
  return { stats, persona, items, sections }
}
export function mergeSheet(actor: Actor, next: Actor): Actor {
  const old = actor.link
  if (!old || old.id !== next.link?.id) return actor
  const stats = { ...next.stats }
  for (const k of new Set([...Object.keys(old.stats), ...Object.keys(actor.stats)])) {
    if (!(k in actor.stats)) delete stats[k]
    else if (actor.stats[k] !== old.stats[k]) stats[k] = actor.stats[k]
  }
  const items = [...next.items],
    local = [...actor.items]
  for (const item of old.items) {
    const i = local.indexOf(item)
    if (i >= 0) local.splice(i, 1)
    else {
      const j = items.indexOf(item)
      if (j >= 0) items.splice(j, 1)
    }
  }
  return {
    ...actor,
    link: next.link,
    stats,
    items: actor.items.join('\n') === old.items.join('\n') ? next.items : [...items, ...local],
    name: actor.name === old.name ? next.name : actor.name,
    persona: actor.persona === old.persona ? next.persona : actor.persona,
  }
}
