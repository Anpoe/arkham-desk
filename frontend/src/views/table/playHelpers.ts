import type { Actor, System, State, Session } from './store'
import { cocChecks, project } from './sheet'
import type { Schema } from '../../api'

export const uid = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
export function newActor(system: System, name: string): Actor {
  const stats: Record<string, number> =
    system === 'coc'
      ? { HP: 10, SAN: 50, MP: 10, 幸运: 50 }
      : { HP: 10, AC: 10, 速度: 30, 临时HP: 0 }
  return { id: uid(), name, stats, items: [] }
}
export function fromSheet(system: System, c: Schema<'CharacterDetail'>) {
  const actor = newActor(system, c.name)
  const data = { ...c.data, ...c.computed }
  const aliases: Record<string, string[]> = {
    HP: ['hp_current', 'current_hp', 'hp', 'hp_max'],
    SAN: ['sanity_current', 'sanity', 'sanity_start'],
    MP: ['mp_current', 'mp', 'mp_max'],
    幸运: ['luck_current', 'luck'],
    AC: ['armor_class', 'ac'],
    速度: ['speed', 'walk_speed'],
    临时HP: ['hp_temp', 'temp_hp'],
  }
  for (const key of Object.keys(actor.stats)) {
    const value = aliases[key]
      .map((k) => data[k])
      .find(
        (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() && Number.isFinite(+v))
      )
    if (value != null) actor.stats[key] = Number(value)
  }
  const { stats, persona, items, sections } = project(c)
  actor.stats = { ...actor.stats, ...stats }
  if (system === 'coc') {
    for (const { name, value } of cocChecks(actor, c))
      if (!Object.hasOwn(actor.stats, name) && name !== '__proto__') actor.stats[name] = value
  }
  actor.items = items
  actor.persona = persona
  actor.link = { id: c.id, name: c.name, stats: actor.stats, items, persona, sections }
  return actor
}
export function rollResult(
  expr: string,
  random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296
) {
  const m = /^(\d{0,2})d(\d{1,4})([+-]\d{1,4})?$/i.exec(expr.replace(/\s/g, ''))
  if (!m || +m[2] < 2 || m[1] === '0' || m[1] === '00')
    throw Error('请输入骰式，例如 1d100 或 2d6+3')
  const dice = Array.from({ length: +m[1] || 1 }, () => 1 + Math.floor(random() * +m[2]))
  return { dice, modifier: m[3] || '', total: dice.reduce((sum, n) => sum + n, Number(m[3] || 0)) }
}
export function roll(expr: string, random?: () => number) {
  const { dice, modifier, total } = rollResult(expr, random)
  return expr + '  ·  ' + dice.join(' + ') + modifier + ' = ' + total
}
export function fork(s: Session, index: number, before: State): Session {
  return {
    ...s,
    id: uid(),
    parentId: s.id,
    codexHost: undefined,
    hostEnded: undefined,
    hostCheck: undefined,
    hostPending: undefined,
    branchAt: index + 1,
    investigation: undefined,
    title: s.title + ' · 分支 ' + (index + 1),
    state: before,
    turns: s.turns.slice(0, index),
  }
}
export function changes(a: State, b: State) {
  const lines: string[] = []
  for (const actor of b.actors) {
    const prev = a.actors.find((x) => x.id === actor.id)
    if (!prev) continue
    for (const [k, v] of Object.entries(actor.stats))
      if (prev.stats[k] !== v)
        lines.push(actor.name + ' · ' + k + ' ' + (prev.stats[k] ?? '—') + ' → ' + v)
    for (const item of actor.items) if (!prev.items.includes(item)) lines.push('获得 ' + item)
    for (const item of prev.items) if (!actor.items.includes(item)) lines.push('移除 ' + item)
  }
  for (const e of b.known)
    if (!e.secret && !a.known.some((x) => x.id === e.id)) lines.push(e.kind + ' · ' + e.name)
  return lines
}
export const modes = { solo: '单人冒险', assist: '辅助主持', party: 'AI 队友' }
