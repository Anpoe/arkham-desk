import StatGroup from './StatGroup'
import { LuHeart, LuShield, LuFootprints, LuTrash2 } from 'react-icons/lu'
import type { Entry } from './store'
import { MentionTextarea } from './MentionTextarea'
import { ComboInput } from './ComboInput'
const ABILITIES = ['力量', '敏捷', '体质', '智力', '感知', '魅力'] as const
const SIZES = ['微型', '小型', '中型', '大型', '巨型', '超巨型'] as const
const CREATURE_TYPES = [
  '类人生物',
  '野兽',
  '异怪',
  '亡灵',
  '构装体',
  '龙类',
  '元素',
  '精类',
  '邪魔',
  '巨人',
  '怪兽',
  '泥怪',
  '植物',
  '天界',
] as const
const ALIGNMENTS = [
  '守序善良',
  '中立善良',
  '混乱善良',
  '守序中立',
  '绝对中立',
  '混乱中立',
  '守序邪恶',
  '中立邪恶',
  '混乱邪恶',
  '无阵营',
  '任意阵营',
] as const
const CR_PRESETS = [
  '0',
  '1/8',
  '1/4',
  '1/2',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '12',
  '15',
  '20',
] as const
const MONSTER_META = ['体型', '类别', '阵营'] as const
const MONSTER_PROPS = [
  '挑战等级',
  '感官',
  '语言',
  '技能',
  '豁免',
  '伤害易伤',
  '伤害抗性',
  '伤害免疫',
  '状态免疫',
] as const
const MONSTER_SECTIONS = [
  { label: '特性', hint: '每条一行，格式：名称：效果' },
  { label: '动作', hint: '每条一行，如：短剑：近战武器攻击，命中+4，触及5尺，伤害5（1d6+2）穿刺' },
  { label: '附赠动作', hint: '如有则填写' },
  { label: '反应', hint: '如有则填写' },
  { label: '传奇动作', hint: '如有则填写' },
  { label: '法术', hint: '施法属性、法术位与已知法术' },
  { label: '战术与士气', hint: '如何作战、何时逃跑或投降' },
] as const

function abilityMod(score: string): string {
  const n = Number(score)
  if (!score.trim() || Number.isNaN(n)) return ''
  const mod = Math.floor((n - 10) / 2)
  return mod >= 0 ? `+${mod}` : String(mod)
}

function parseMonster(text: string) {
  const normalized = text.replace(/(^|\r?\n)【第\s*\d+\s*页】\s*/g, '$1').trim()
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
    const abilRe = /(力量|敏捷|体质|智力|感知|魅力)\s*[：:]?\s*(\d+)(?:\s*[（(]\s*[+-]?\d+\s*[）)])?/g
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
      const sizeMatch = cleanedLine.match(/^(微型|小型|中型|大型|巨型|超巨型)\s*[·•,，]?\s*(.+?)\s*[，,·•]\s*(.+)$/)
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

function serializeMonster(
  kv: Map<string, string>,
  scores: Record<string, string>,
  sections: Map<string, string>,
  extras: { label?: string; body: string }[]
) {
  const out: string[] = []
  for (const k of MONSTER_META) {
    const v = (kv.get(k) ?? '').trim()
    if (v) out.push(`${k}：${v}`)
  }
  for (const k of ['护甲等级', '生命值', '速度']) {
    const v = (kv.get(k) ?? '').trim()
    if (v) out.push(`${k}：${v}`)
  }
  if (ABILITIES.some((a) => (scores[a] ?? '').trim())) {
    out.push(
      ABILITIES.filter((a) => scores[a]?.trim())
        .map((a) => {
          const s = scores[a].trim()
          return `${a}${s}（${abilityMod(s)}）`
        })
        .join(' ')
    )
  }
  for (const k of MONSTER_PROPS) {
    const v = (kv.get(k) ?? '').trim()
    if (v) out.push(`${k}：${v}`)
  }
  for (const s of MONSTER_SECTIONS) {
    const v = (sections.get(s.label) ?? '').trim()
    if (v) out.push(`【${s.label}】\n${v}`)
  }
  for (const ex of extras) {
    if (!ex.body.trim()) continue
    out.push(ex.label ? `【${ex.label}】\n${ex.body.trim()}` : ex.body.trim())
  }
  return out.join('\n')
}

export function MonsterEditor({
  text,
  change,
  entries,
  currentId,
}: {
  text: string
  change: (text: string) => void
  entries?: Entry[]
  currentId?: string
}) {
  const { kv, scores, sections, extras } = parseMonster(text)
  const setKv = (k: string, v: string) => {
    const next = new Map(kv)
    next.set(k, v)
    change(serializeMonster(next, scores, sections, extras))
  }
  const setScore = (k: string, v: string) => {
    const next = { ...scores, [k]: v }
    change(serializeMonster(kv, next, sections, extras))
  }
  const setSec = (k: string, v: string) => {
    const next = new Map(sections)
    next.set(k, v)
    change(serializeMonster(kv, scores, next, extras))
  }

  return (
    <div className="folio-sections stat-book fade-in">
      <div className="vital-strip">
        {(
          [
            ['护甲等级', LuShield],
            ['生命值', LuHeart],
            ['速度', LuFootprints],
          ] as const
        ).map(([k, Icon]) => (
          <label key={k}>
            <span>
              <Icon />
              {k}
            </span>
            <input
              aria-label={k}
              placeholder="—"
              value={kv.get(k) ?? ''}
              onChange={(e) => setKv(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="score-strip">
        {ABILITIES.map((a, i) => (
          <label key={a}>
            <span>
              {a} <small>{['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'][i]}</small>
            </span>
            <input
              type="number"
              aria-label={a}
              placeholder="—"
              value={scores[a]}
              onChange={(e) => setScore(a, e.target.value)}
            />
            {scores[a] && <em>{abilityMod(scores[a])}</em>}
          </label>
        ))}
      </div>
      {Object.entries({
        生物信息: ['体型', '类别', '阵营', '挑战等级'],
        技能与豁免: ['技能', '豁免'],
        感官与语言: ['感官', '语言'],
        防御特性: ['伤害易伤', '伤害抗性', '伤害免疫', '状态免疫'],
      }).map(([title, keys]) => (
        <StatGroup
          key={title}
          title={title}
          primary={title === '生物信息'}
          count={keys.filter((k) => kv.get(k)).length}
        >
          {keys.map((k) => {
            const choices: Record<string, readonly string[]> = {
              体型: SIZES,
              类别: CREATURE_TYPES,
              阵营: ALIGNMENTS,
              挑战等级: CR_PRESETS,
            }
            return (
              <label className="folio-section-field" key={k}>
                <span>{k}</span>
                {choices[k] ? (
                  <ComboInput
                    aria-label={k}
                    options={choices[k]}
                    title="可选择或直接输入"
                    value={kv.get(k) ?? ''}
                    onChange={(v) => setKv(k, v)}
                  />
                ) : (
                  <input
                    aria-label={k}
                    value={kv.get(k) ?? ''}
                    onChange={(ev) => setKv(k, ev.target.value)}
                  />
                )}
              </label>
            )
          })}
        </StatGroup>
      ))}
      {Object.entries({
        特性与战术: ['特性', '战术与士气'],
        战斗动作: ['动作', '附赠动作', '反应', '传奇动作'],
        施法能力: ['法术'],
      }).map(([title, keys]) => (
        <StatGroup key={title} title={title} count={keys.filter((k) => sections.get(k)).length}>
          {MONSTER_SECTIONS.filter((x) => keys.includes(x.label)).map((s) => (
            <label key={s.label} className="folio-section-field">
              <span title={s.hint}>{s.label}</span>
              <MentionTextarea
                entries={entries}
                currentId={currentId}
                aria-label={s.label}
                title={s.hint}
                aria-description={s.hint}
                rows={2}
                value={sections.get(s.label) ?? ''}
                onChange={(v) => setSec(s.label, v)}
              />
            </label>
          ))}
        </StatGroup>
      ))}
      {extras.map((ex, i) => (
        <div key={`mx-${i}`} className="folio-section-field folio-custom-section">
          <div className="folio-custom-head">
            <input
              aria-label={`怪物自定义小节标题 ${i + 1}`}
              value={ex.label ?? ''}
              placeholder="小节标题（如：特殊能力、DM备注）"
              onChange={(e) => {
                const nextExtras = extras.map((x, j) =>
                  j === i ? { ...x, label: e.target.value } : x
                )
                change(serializeMonster(kv, scores, sections, nextExtras))
              }}
            />
            <button
              type="button"
              aria-label="删除小节"
              onClick={() => {
                const nextExtras = extras.filter((_, j) => j !== i)
                change(serializeMonster(kv, scores, sections, nextExtras))
              }}
            >
              <LuTrash2 />
            </button>
          </div>
          <MentionTextarea
            entries={entries}
            currentId={currentId}
            aria-label={ex.label || '补充说明'}
            rows={3}
            value={ex.body}
            onChange={(v) => {
              const nextExtras = extras.map((x, j) => (j === i ? { ...x, body: v } : x))
              change(serializeMonster(kv, scores, sections, nextExtras))
            }}
          />
        </div>
      ))}
    </div>
  )
}
