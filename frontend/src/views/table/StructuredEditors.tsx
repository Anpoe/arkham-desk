import { useRef, useState } from 'react'
import { LuChevronDown, LuPlus, LuTrash2 } from 'react-icons/lu'
import type { Entry } from './store'

export function ComboInput({
  options,
  value,
  onChange,
  onCommit,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  options: readonly string[]
  value: string
  onChange: (value: string) => void
  onCommit?: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const q = value.trim().toLowerCase()
  const filtered = q ? options.filter((o) => o.toLowerCase().includes(q)) : [...options]
  const list = filtered.length ? filtered : [...options]

  function choose(option: string) {
    onChange(option)
    onCommit?.(option)
    setOpen(false)
  }

  return (
    <div className="folio-combo" ref={wrapRef}>
      <input
        value={value}
        autoComplete="off"
        onFocus={() => {
          setOpen(true)
          setActive(0)
        }}
        onBlur={(e) => {
          setTimeout(() => setOpen(false), 120)
          props.onBlur?.(e)
        }}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (open && list.length) {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((i) => (i + 1) % list.length)
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => (i - 1 + list.length) % list.length)
              return
            }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && list[active]) {
              if (!onCommit) {
                e.preventDefault()
                choose(list[active])
                return
              }
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              setOpen(false)
              return
            }
          }
          props.onKeyDown?.(e)
        }}
        {...props}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="展开选项"
        className="folio-combo-caret"
        onMouseDown={(e) => {
          e.preventDefault()
          setOpen((v) => !v)
        }}
      >
        <LuChevronDown />
      </button>
      {open && list.length > 0 && (
        <ul className="folio-mention-menu fade-in" role="listbox">
          {list.map((opt, i) => (
            <li key={opt} role="option" aria-selected={opt === value}>
              <button
                type="button"
                className={i === active || opt === value ? 'active' : undefined}
                onMouseDown={(e) => {
                  e.preventDefault()
                  choose(opt)
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span>{opt}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function MentionTextarea({
  entries = [],
  currentId,
  value,
  onChange,
  onPickEntry,
  ...props
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  entries?: Entry[]
  currentId?: string
  value: string
  onChange: (value: string) => void
  onPickEntry?: (entry: Entry) => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(null)
  const [active, setActive] = useState(0)

  const candidates = mention
    ? entries
        .filter((e) => {
          if (e.id === currentId) return false
          const q = mention.query.trim().toLowerCase()
          if (!q) return true
          return e.name.toLowerCase().includes(q) || e.kind.toLowerCase().includes(q)
        })
        .slice(0, 8)
    : []

  function updateMention(text: string, caret: number | null) {
    if (caret == null) {
      setMention(null)
      return
    }
    const before = text.slice(0, caret)
    const m = before.match(/@([^\s@\n]{0,20})$/)
    if (m) {
      setMention({ start: caret - m[0].length, end: caret, query: m[1] })
      setActive(0)
    } else {
      setMention(null)
    }
  }

  function pick(target: Entry) {
    if (!mention) return
    const next = value.slice(0, mention.start) + target.name + value.slice(mention.end)
    const pos = mention.start + target.name.length
    onChange(next)
    onPickEntry?.(target)
    setMention(null)
    requestAnimationFrame(() => {
      ref.current?.focus()
      ref.current?.setSelectionRange(pos, pos)
    })
  }

  return (
    <div className="folio-mention-wrap">
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          updateMention(e.target.value, e.target.selectionStart)
        }}
        onClick={(e) => updateMention(value, (e.target as HTMLTextAreaElement).selectionStart)}
        onBlur={() => setTimeout(() => setMention(null), 120)}
        onKeyDown={(e) => {
          if (!mention || !candidates.length) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((i) => (i + 1) % candidates.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => (i - 1 + candidates.length) % candidates.length)
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault()
            pick(candidates[active] ?? candidates[0])
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setMention(null)
          }
        }}
        {...props}
      />
      {mention && candidates.length > 0 && (
        <ul className="folio-mention-menu fade-in" role="listbox" aria-label="引用词条">
          {candidates.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={i === active ? 'active' : undefined}
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick(c)
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="record-kind">{c.kind}</span>
                <span>{c.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type TableRow = { roll: string; result: string; note: string }

function parseRandomTable(text: string): {
  intro: string
  dieLabel: string
  rows: TableRow[]
} {
  const lines = text.split(/\r?\n/)
  const introLines: string[] = []
  const rawTable: string[][] = []
  let inTable = false
  for (const line of lines) {
    const t = line.trim()
    if (t.startsWith('|') && t.endsWith('|') && t.length >= 3) {
      inTable = true
      rawTable.push(
        t
          .slice(1, -1)
          .split('|')
          .map((c) => c.trim())
      )
    } else if (!inTable) {
      introLines.push(line)
    }
  }
  let dieLabel = 'd6'
  let rows: TableRow[] = []
  if (rawTable.length) {
    const [head, ...rest] = rawTable
    if (head[0]) dieLabel = head[0]
    rows = rest
      .filter((r) => !(r.length > 0 && r.every((c) => /^:?-{2,}:?$/.test(c))))
      .map((r) => ({ roll: r[0] ?? '', result: r[1] ?? '', note: r[2] ?? '' }))
  }
  if (!rows.length) {
    rows = Array.from({ length: 6 }, (_, i) => ({ roll: String(i + 1), result: '', note: '' }))
  }
  return { intro: introLines.join('\n').trim(), dieLabel, rows }
}

function serializeRandomTable(intro: string, dieLabel: string, rows: TableRow[]) {
  const header = `| ${dieLabel || 'd' + rows.length} | 结果 | 说明 |`
  const body = rows.map((r) => `| ${r.roll.trim()} | ${r.result.trim()} | ${r.note.trim()} |`)
  const table = [header, ...body].join('\n')
  return intro.trim() ? `${intro.trim()}\n\n${table}` : table
}

const DIE_OPTIONS = [4, 6, 8, 10, 12, 20]

export function RandomTableEditor({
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
  const parsed = parseRandomTable(text)
  const { intro, dieLabel, rows } = parsed

  const resizeRows = (count: number, nextDie?: string) => {
    const n = Math.max(1, Math.min(100, count))
    const nextRows = Array.from({ length: n }, (_, i) =>
      rows[i] ? rows[i] : { roll: String(i + 1), result: '', note: '' }
    )
    change(serializeRandomTable(intro, nextDie ?? `d${n}`, nextRows))
  }

  return (
    <div className="folio-sections fade-in">
      <div className="folio-table-controls">
        <span className="folio-table-label">骰子 / 行数</span>
        {DIE_OPTIONS.map((n) => (
          <button
            key={n}
            type="button"
            className={rows.length === n && dieLabel === `d${n}` ? 'active' : undefined}
            onClick={() => resizeRows(n, `d${n}`)}
          >
            d{n}
          </button>
        ))}
        <label className="folio-table-count">
          自定义
          <input
            type="number"
            aria-label="自定义行数"
            min={1}
            max={100}
            value={rows.length}
            onChange={(e) => {
              const v = Math.trunc(Number(e.target.value))
              if (v >= 1 && v <= 100) resizeRows(v)
            }}
          />
        </label>
        <button
          type="button"
          onClick={() =>
            change(
              serializeRandomTable(intro, dieLabel, [
                ...rows,
                { roll: String(rows.length + 1), result: '', note: '' },
              ])
            )
          }
        >
          <LuPlus />
          添加行
        </button>
      </div>
      <label className="folio-section-field">
        <span>表格说明（可选）</span>
        <MentionTextarea
          entries={entries}
          currentId={currentId}
          aria-label="表格说明"
          placeholder="何时掷这张表、输入 @ 引用其他词条…"
          rows={2}
          value={intro}
          onChange={(v) => change(serializeRandomTable(v, dieLabel, rows))}
        />
      </label>
      <div className="folio-rand-rows">
        <div className="folio-rand-head">
          <span>点数</span>
          <span>结果</span>
          <span>说明</span>
          <span />
        </div>
        {rows.map((row, i) => (
          <div key={i} className="folio-rand-row">
            <input
              aria-label={`第 ${i + 1} 行点数`}
              value={row.roll}
              onChange={(e) => {
                const next = rows.map((r, j) => (j === i ? { ...r, roll: e.target.value } : r))
                change(serializeRandomTable(intro, dieLabel, next))
              }}
            />
            <input
              aria-label={`第 ${i + 1} 行结果`}
              placeholder="结果名称"
              value={row.result}
              onChange={(e) => {
                const next = rows.map((r, j) => (j === i ? { ...r, result: e.target.value } : r))
                change(serializeRandomTable(intro, dieLabel, next))
              }}
            />
            <input
              aria-label={`第 ${i + 1} 行说明`}
              placeholder="细节说明"
              value={row.note}
              onChange={(e) => {
                const next = rows.map((r, j) => (j === i ? { ...r, note: e.target.value } : r))
                change(serializeRandomTable(intro, dieLabel, next))
              }}
            />
            <button
              type="button"
              aria-label={`删除第 ${i + 1} 行`}
              disabled={rows.length <= 1}
              onClick={() => {
                const next = rows.filter((_, j) => j !== i)
                change(serializeRandomTable(intro, dieLabel, next))
              }}
            >
              <LuTrash2 />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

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
const CR_PRESETS = ['0', '1/8', '1/4', '1/2', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '12', '15', '20'] as const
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
  { label: '战术与士气', hint: '如何作战、何时逃跑或投降' },
] as const

function abilityMod(score: string): string {
  const n = Number(score)
  if (!score.trim() || Number.isNaN(n)) return '+0'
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
    else if (known.has(label)) sections.set(label, [sections.get(label), body].filter(Boolean).join('\n'))
    else extras.push({ label, body })
  }

  let subtitle = ''
  const kv = new Map<string, string>()
  const scores: Record<string, string> = Object.fromEntries(ABILITIES.map((a) => [a, '']))
  const extraCore: string[] = []

  for (const raw of coreLines) {
    const line = raw.trim()
    if (!line) continue
    const abils = [...line.matchAll(/(力量|敏捷|体质|智力|感知|魅力)\s*(\d+)/g)]
    if (abils.length === 6) {
      for (const a of abils) scores[a[1]] = a[2]
      continue
    }
    const stat = line.match(
      /^(体型|类别|阵营|护甲等级|生命值|速度|挑战等级|感官|语言|技能|豁免|伤害易伤|伤害抗性|伤害免疫|状态免疫)\s*[：:]\s*(.*)$/
    )
    if (stat) {
      kv.set(stat[1], stat[2])
      continue
    }
    if (!subtitle && !kv.size) subtitle = line
    else extraCore.push(line)
  }

  if (extraCore.length) {
    extras.unshift({ label: '补充说明', body: extraCore.join('\n') })
  }
  return { subtitle, kv, scores, sections, extras }
}

function serializeMonster(
  subtitle: string,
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
  if (!MONSTER_META.some((k) => (kv.get(k) ?? '').trim()) && subtitle.trim()) {
    out.push(subtitle.trim())
  }
  for (const k of ['护甲等级', '生命值', '速度']) {
    const v = (kv.get(k) ?? '').trim()
    if (v) out.push(`${k}：${v}`)
  }
  if (ABILITIES.some((a) => (scores[a] ?? '').trim())) {
    out.push(
      ABILITIES.map((a) => {
        const s = (scores[a] ?? '').trim() || '10'
        return `${a}${s}（${abilityMod(s)}）`
      }).join(' ')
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
  const { subtitle, kv, scores, sections, extras } = parseMonster(text)
  const setKv = (k: string, v: string) => {
    const next = new Map(kv)
    next.set(k, v)
    change(serializeMonster(subtitle, next, scores, sections, extras))
  }
  const setScore = (k: string, v: string) => {
    const next = { ...scores, [k]: v }
    change(serializeMonster(subtitle, kv, next, sections, extras))
  }
  const setSec = (k: string, v: string) => {
    const next = new Map(sections)
    next.set(k, v)
    change(serializeMonster(subtitle, kv, scores, next, extras))
  }

  return (
    <div className="folio-sections fade-in">
      <div className="folio-monster-vitals">
        <label className="folio-section-field">
          <span>体型</span>
          <ComboInput
            options={SIZES}
            aria-label="体型"
            placeholder="选择或自定义（如：中型）"
            value={kv.get('体型') ?? ''}
            onChange={(v) => setKv('体型', v)}
          />
        </label>
        <label className="folio-section-field">
          <span>类别</span>
          <ComboInput
            options={CREATURE_TYPES}
            aria-label="类别"
            placeholder="选择或自定义（如：类人生物）"
            value={kv.get('类别') ?? ''}
            onChange={(v) => setKv('类别', v)}
          />
        </label>
        <label className="folio-section-field">
          <span>阵营</span>
          <ComboInput
            options={ALIGNMENTS}
            aria-label="阵营"
            placeholder="选择或自定义（如：中立邪恶）"
            value={kv.get('阵营') ?? ''}
            onChange={(v) => setKv('阵营', v)}
          />
        </label>
      </div>
      <div className="folio-monster-vitals">
        {(['护甲等级', '生命值', '速度'] as const).map((k) => (
          <label key={k} className="folio-section-field">
            <span>{k}</span>
            <input
              aria-label={k}
              placeholder={k === '护甲等级' ? '15（皮甲、盾牌）' : k === '生命值' ? '7（2d6）' : '30尺'}
              value={kv.get(k) ?? ''}
              onChange={(e) => setKv(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="folio-monster-abilities">
        {ABILITIES.map((a) => (
          <label key={a} className="folio-section-field">
            <span>
              {a} <em>{abilityMod(scores[a])}</em>
            </span>
            <input
              type="number"
              aria-label={a}
              placeholder="10"
              value={scores[a]}
              onChange={(e) => setScore(a, e.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="folio-monster-props">
        {MONSTER_PROPS.map((k) => (
          <label key={k} className="folio-section-field">
            <span>{k}</span>
            {k === '挑战等级' ? (
              <ComboInput
                options={CR_PRESETS}
                aria-label={k}
                placeholder="选择或自定义，如：1/4（50 XP）"
                value={kv.get(k) ?? ''}
                onChange={(v) => setKv(k, v)}
              />
            ) : (
              <input
                aria-label={k}
                value={kv.get(k) ?? ''}
                onChange={(e) => setKv(k, e.target.value)}
              />
            )}
          </label>
        ))}
      </div>
      {MONSTER_SECTIONS.map((s) => (
        <label key={s.label} className="folio-section-field">
          <span>{s.label}</span>
          <MentionTextarea
            entries={entries}
            currentId={currentId}
            aria-label={s.label}
            placeholder={s.hint}
            rows={s.label === '特性' || s.label === '动作' ? 3 : 2}
            value={sections.get(s.label) ?? ''}
            onChange={(v) => setSec(s.label, v)}
          />
        </label>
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
                change(serializeMonster(subtitle, kv, scores, sections, nextExtras))
              }}
            />
            <button
              type="button"
              aria-label="删除小节"
              onClick={() => {
                const nextExtras = extras.filter((_, j) => j !== i)
                change(serializeMonster(subtitle, kv, scores, sections, nextExtras))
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
              change(serializeMonster(subtitle, kv, scores, sections, nextExtras))
            }}
          />
        </div>
      ))}
    </div>
  )
}
