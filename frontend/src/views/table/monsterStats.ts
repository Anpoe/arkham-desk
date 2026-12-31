export const ABILITIES = ['力量', '敏捷', '体质', '智力', '感知', '魅力'] as const
export const MONSTER_SECTIONS = [
  { label: '特性', hint: '每条一行，格式：名称：效果' },
  { label: '动作', hint: '每条一行，如：短剑：近战武器攻击，命中+4，触及5尺，伤害5（1d6+2）穿刺' },
  { label: '附赠动作', hint: '如有则填写' },
  { label: '反应', hint: '如有则填写' },
  { label: '传奇动作', hint: '如有则填写' },
  { label: '法术', hint: '施法属性、法术位与已知法术' },
  { label: '战术与士气', hint: '如何作战、何时逃跑或投降' },
] as const

export function abilityMod(score: string): string {
  const n = Number(score)
  if (!score.trim() || Number.isNaN(n)) return ''
  const mod = Math.floor((n - 10) / 2)
  return mod >= 0 ? `+${mod}` : String(mod)
}

// Only adapt the compact legacy header. Leave secondary AC/HP in actions untouched.
export function normalizeMonsterHeader(text: string) {
  const head =
    /^(AC|护甲等级)[：: \t]*(\d+[^，,。\n]*)[，,]\s*(?:HP|生命值)[：: \t]*(\d+[^，,。\n]*)[，,]\s*速度[：: \t]*([^。\n]+)。/im
  const match = head.exec(text)
  if (!match) return text
  const lines = ['护甲等级：' + match[2], '生命值：' + match[3], '速度：' + match[4]]
  let rest = text.slice(match.index + match[0].length)
  const scores: string[] = []
  let tail = rest
  for (const name of ABILITIES) {
    const pair = tail.match(
      /^[ \t、，,]*(力量|敏捷|体质|智力|感知|魅力)[：: \t]*(\d+)(?:[ \t]*[（(]([+-]?\d+)[）)])?/
    )
    if (!pair || pair[1] !== name) break
    scores.push(name + pair[2] + '（' + (pair[3] ?? abilityMod(pair[2])) + '）')
    tail = tail.slice(pair[0].length)
  }
  if (scores.length === ABILITIES.length && /^([。]|$|\n)/.test(tail)) {
    lines.push(scores.join(' '))
    rest = tail.replace(/^。/, '')
  }
  const skills = rest.match(
    /^((?:[\u4e00-\u9fff]{2,6}[+-]\d+[，,])*[\u4e00-\u9fff]{2,6}[+-]\d+)[。，,]/
  )
  if (skills) {
    lines.push('技能：' + skills[1])
    rest = rest.slice(skills[0].length)
  }
  const senses = rest.match(/^((?:盲视|黑暗视觉|震颤感知|真实视觉|被动察觉)[^。\n]*)。/)
  if (senses) {
    lines.push('感官：' + senses[1])
    rest = rest.slice(senses[0].length)
  }
  const cr = rest.match(/^CR\s*(\d[^。\n]*)。/i)
  if (cr) {
    lines.push('挑战等级：' + cr[1])
    rest = rest.slice(cr[0].length)
  }
  return text.slice(0, match.index) + [...lines, rest].join('\n')
}

export function parseMonster(text: string) {
  const normalized = normalizeMonsterHeader(text)
    .replace(/(^|\r?\n)【第\s*\d+\s*页】\s*/g, '$1')
    .trim()
  const parts = normalized ? normalized.split(/\r?\n(?=【[^】\n]{1,80}】)/) : []
  const coreLines: string[] = []
  const sections = new Map<string, string>()
  const extras: { label?: string; body: string }[] = []
  const known = new Set<string>(MONSTER_SECTIONS.map((s) => s.label))

  for (const part of parts) {
    const m = part.match(/^【([^】\n]{1,80})】\s*/)
    const label = m?.[1]
    const body = part.slice(m?.[0].length ?? 0).trim()
    if (!label) coreLines.push(...body.split(/\r?\n/))
    else if (known.has(label))
      sections.set(label, [sections.get(label), body].filter(Boolean).join('\n'))
    else extras.push({ label, body })
  }

  const kv = new Map<string, string>()
  const scores: Record<string, string> = Object.fromEntries(ABILITIES.map((a) => [a, '']))
  const extraCore: string[] = []

  for (const raw of coreLines) {
    const line = raw.trim()
    if (!line) continue
    const abilRe =
      /(力量|敏捷|体质|智力|感知|魅力)\s*[：:]?\s*(\d+)(?:\s*[（(]\s*[+-]?\d+\s*[）)])?/g
    const abils = [...line.matchAll(abilRe)]
    const abilRem = line
      .replace(/^(?:属性|六维|能力值?)\s*[：:]\s*/, '')
      .replace(abilRe, '')
      .replace(/[\s·、，,;；|]/g, '')
    if (abils.length && abils.every((a) => !scores[a[1]]) && !abilRem) {
      for (const a of abils) scores[a[1]] = a[2]
      continue
    }
    const stat = line.match(
      /^(体型|类别|阵营|护甲等级|生命值|速度|挑战等级|感官|语言|技能|豁免|伤害易伤|伤害抗性|伤害免疫|状态免疫)\s*[：:]\s*(.*)$/
    )
    if (stat && !kv.has(stat[1])) {
      kv.set(stat[1], stat[2])
      continue
    }
    // Accept combined D&D summary lines like "中型类人生物（任意种族），守序善良" or "小型 · 植物 · 无阵营".
    if (!kv.has('体型') && !kv.has('类别') && !kv.has('阵营')) {
      const cleanedLine = line.replace(/[。.]$/, '').trim()
      const sizeMatch = cleanedLine.match(
        /^(微型|小型|中型|大型|巨型|超巨型)\s*[·•,，]?\s*(.+?)\s*[，,·•]\s*(.+)$/
      )
      if (sizeMatch && sizeMatch[2].length <= 24 && sizeMatch[3].length <= 16) {
        kv.set('体型', sizeMatch[1])
        kv.set('类别', sizeMatch[2].trim())
        kv.set('阵营', sizeMatch[3].trim())
        continue
      }
    }
    extraCore.push(line)
  }

  if (extraCore.length) {
    extras.unshift({ label: '补充说明', body: extraCore.join('\n') })
  }
  return { kv, scores, sections, extras }
}
