import TextMarkdown from '../../../components/TextMarkdown'
import { hasMarkdown } from '../../../components/markdownExtras'
import type { Entry } from '../store'
import { LuBookMarked, LuBookOpen, LuDrama, LuFileText } from 'react-icons/lu'

const FOOT_LINE = /^(?:出处|翻译|旧版兼容|来源)/
const ACTION_HEADER = /^[^\s，。；：！？,.!?（）()【】]{1,14}$/
const ATTACK_LEAD = /^(近战\/远程(?:武器|法术)攻击：|近战(?:武器|法术)攻击：|远程(?:武器|法术)攻击：)/

export type WikiLinkContext = {
  entries: Entry[]
  currentId?: string
  onOpen: (e: Entry) => void
}

function buildLinkRegex(ctx?: WikiLinkContext): { regex: RegExp; byName: Map<string, Entry> } | null {
  if (!ctx?.entries.length) return null
  const byName = new Map<string, Entry>()
  for (const e of ctx.entries) {
    if (e.id === ctx.currentId) continue
    const name = e.name.trim()
    if (name.length < 2 || name.length > 30) continue
    if (!byName.has(name)) byName.set(name, e)
  }
  if (!byName.size) return null
  const escaped = [...byName.keys()]
    .sort((a, b) => b.length - a.length)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return { regex: new RegExp(`(${escaped.join('|')})`, 'g'), byName }
}

function linkify(text: string, ctx: WikiLinkContext | undefined, keyPrefix: string): React.ReactNode {
  const matcher = buildLinkRegex(ctx)
  if (!matcher || !text) return text
  const parts = text.split(matcher.regex)
  if (parts.length === 1) return text
  return parts.map((seg, i) => {
    const target = matcher.byName.get(seg)
    if (!target) return seg
    return (
      <button
        key={`${keyPrefix}-wl-${i}`}
        type="button"
        className="record-wikilink"
        title={`查看 ${target.kind} · ${target.name}`}
        onClick={() => ctx!.onOpen(target)}
      >
        {seg}
      </button>
    )
  })
}

const STAT_KEYS =
  /^(体型|类别|阵营|护甲等级|生命值|速度|豁免|技能|伤害易伤|伤害抗性|伤害免疫|状态免疫|感官|语言|挑战等级|熟练加值)\s*[：:]\s*(.+)$/
const ABILITY_PAIR = /(力量|敏捷|体质|智力|感知|魅力)\s*[：:]?\s*(\d+)\s*[（(]\s*([+-]?\d+)\s*[）)]/g

function renderRichLine(line: string, key: number, ctx?: WikiLinkContext) {
  const lead = line.match(ATTACK_LEAD)
  if (!lead) {
    const named = line.match(/^([^：:，。]{1,18})[：:]\s*(.+)$/)
    if (!named) return <p key={key}>{linkify(line, ctx, `rl${key}`)}</p>
    const parts = named[2].split(/(命中[：:]\s*[+-]?\d+|伤害[：:]\s*[^。；]+|DC\s*\d+)/)
    return (
      <p key={key}>
        <strong className="record-stat-name">{named[1]}：</strong>
        {parts.map((seg, i) =>
          /^(命中[：:]|伤害[：:]|DC\s*\d+)/.test(seg) ? (
            <strong key={i} className="record-ref-hit">
              {seg}
            </strong>
          ) : (
            <span key={i}>{linkify(seg, ctx, `rp${key}-${i}`)}</span>
          )
        )}
      </p>
    )
  }
  const rest = line.slice(lead[0].length)
  const hitParts = rest.split(/(命中[：:]\s*[^\s，。；,]+)/)
  return (
    <p key={key}>
      <span className="record-ref-lead">{lead[0]}</span>
      {hitParts.map((seg, i) =>
        /^命中[：:]/.test(seg) ? (
          <strong key={i} className="record-ref-hit">
            {seg}
          </strong>
        ) : (
          <span key={i}>{linkify(seg, ctx, `rh${key}-${i}`)}</span>
        )
      )}
    </p>
  )
}

function parsePureAbilities(body: string): { label: string; score: string; mod: string }[] | null {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (!lines.length) return null
  const out: { label: string; score: string; mod: string }[] = []
  for (const line of lines) {
    const abil = [...line.matchAll(ABILITY_PAIR)]
    const remainder = line
      .replace(/^(?:属性|六维|能力值?)\s*[：:]\s*/, '')
      .replace(ABILITY_PAIR, '')
      .replace(/[\s·、，,;；|]/g, '')
    if (!abil.length || remainder) return null
    out.push(...abil.map((m) => ({ label: m[1], score: m[2], mod: m[3] })))
  }
  return out.length >= 6 ? out : null
}

function isStatBlock(body: string): boolean {
  return /(?:^|\n)护甲等级\s*[：:]/.test(body) && /(?:^|\n)生命值\s*[：:]/.test(body)
}

function renderStatBlock(
  content: string,
  extraAbilities: { label: string; score: string; mod: string }[] = []
) {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const subtitle: string[] = []
  const vitals: [string, string][] = []
  const props: [string, string][] = []
  let abilities: { label: string; score: string; mod: string }[] = []
  const rest: string[] = []
  let inRest = false

  for (const line of lines) {
    if (!inRest) {
      const abil = [...line.matchAll(ABILITY_PAIR)]
      const remainder = line
        .replace(/^(?:属性|六维|能力值?)\s*[：:]\s*/, '')
        .replace(ABILITY_PAIR, '')
        .replace(/[\s·、，,;；|]/g, '')
      if (abil.length === 6 || (abil.length > 0 && !remainder)) {
        abilities = [...abilities, ...abil.map((m) => ({ label: m[1], score: m[2], mod: m[3] }))]
        continue
      }
      const stat = line.match(STAT_KEYS)
      if (stat) {
        if (['体型', '类别', '阵营'].includes(stat[1])) subtitle.push(stat[2])
        else if (['护甲等级', '生命值', '速度'].includes(stat[1])) vitals.push([stat[1], stat[2]])
        else props.push([stat[1], stat[2]])
        continue
      }
      if (!vitals.length && !abilities.length && !props.length) {
        subtitle.push(line)
        continue
      }
      inRest = true
    }
    rest.push(line)
  }

  if (!abilities.length && extraAbilities.length) {
    abilities = extraAbilities
  }

  return (
    <div className="record-statblock">
      {!!subtitle.length && <p className="record-stat-sub">{subtitle.join(' · ')}</p>}
      {!!vitals.length && (
        <div className="record-stat-vitals">
          {vitals.map(([k, v]) => (
            <div key={k}>
              <span>{k}</span>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
      )}
      {!!abilities.length && (
        <div className="record-stat-abilities">
          {abilities.map((a) => (
            <div key={a.label}>
              <span>{a.label}</span>
              <strong>{a.score}</strong>
              <em>{a.mod}</em>
            </div>
          ))}
        </div>
      )}
      {!!props.length && (
        <dl className="record-stat-props">
          {props.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!rest.length && (
        <div className="record-stat-rest">{rest.map((line, i) => renderRichLine(line, i))}</div>
      )}
    </div>
  )
}

function renderRefLine(line: string, key: number) {
  return renderRichLine(line, key)
}

function renderReference(content: string) {
  const rawLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const bodyLines: string[] = []
  const footLines: string[] = []
  for (const line of rawLines) {
    if (FOOT_LINE.test(line)) footLines.push(line)
    else bodyLines.push(line)
  }
  const hasMeta =
    bodyLines.length > 0 &&
    bodyLines[0].includes(' · ') &&
    /(?:稀有度|价格|伤害|AC|施法时间|射程|戏法|\d+环)/.test(bodyLines[0])
  const metaChips = hasMeta ? bodyLines.shift()!.split(' · ').filter(Boolean) : []

  const nodes: React.ReactNode[] = []
  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i]
    const next = bodyLines[i + 1]
    if (ACTION_HEADER.test(line) && next && !ACTION_HEADER.test(next)) {
      nodes.push(
        <div key={i} className="record-ref-entry">
          <div className="record-ref-action">{line}</div>
          {renderRefLine(next, i + 0.5)}
        </div>
      )
      i++
    } else if (/^【[^】\n]+】$/.test(line)) {
      nodes.push(
        <div key={i} className="record-ref-section">
          {line.slice(1, -1)}
        </div>
      )
    } else {
      nodes.push(renderRefLine(line, i))
    }
  }

  return (
    <div className="record-ref-body">
      {!!metaChips.length && (
        <div className="record-ref-meta">
          {metaChips.map((chip, i) => (
            <span key={i}>{chip}</span>
          ))}
        </div>
      )}
      <div className="record-ref-content">{nodes}</div>
      {!!footLines.length && (
        <footer className="record-ref-foot">
          {footLines.map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </footer>
      )}
    </div>
  )
}

function parseTableRow(line: string): string[] | null {
  const t = line.trim()
  if (!t.startsWith('|') || !t.endsWith('|') || t.length < 3) return null
  return t
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim())
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c))
}

function renderTextOrTables(text: string, ctx?: WikiLinkContext) {
  const lines = text.split(/\r?\n/)
  const out: React.ReactNode[] = []
  let prose: string[] = []
  let tableRows: string[][] = []

  const flushProse = (key: string) => {
    const joined = prose.join('\n').trim()
    if (joined) {
      out.push(
        <p key={key} className="record-copy">
          {linkify(joined, ctx, key)}
        </p>
      )
    }
    prose = []
  }

  const flushTable = (key: string) => {
    if (tableRows.length < 2) {
      for (const r of tableRows) prose.push('| ' + r.join(' | ') + ' |')
      tableRows = []
      return
    }
    const [head, ...rest] = tableRows
    const rows = rest.filter((r) => !isSeparatorRow(r))
    out.push(
      <div key={key} className="record-table-wrap">
        <table className="record-table">
          <thead>
            <tr>
              {head.map((cell, ci) => (
                <th key={ci}>{cell}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri}>
                {head.map((_, ci) => (
                  <td key={ci}>{linkify(row[ci] ?? '', ctx, `${key}-${ri}-${ci}`)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
    tableRows = []
  }

  for (let i = 0; i < lines.length; i++) {
    const cells = parseTableRow(lines[i])
    if (cells) {
      flushProse('p' + i)
      tableRows.push(cells)
    } else {
      if (tableRows.length) flushTable('t' + i)
      prose.push(lines[i])
    }
  }
  if (tableRows.length) flushTable('tend')
  flushProse('pend')
  return out
}

function isPlaceholder(s: string) {
  return /^(?:待补充|暂无|无|待定)[。.\s]*$/.test(s.trim())
}

function mergeSectionBody(prev: string, next: string): string {
  const p = prev.trim()
  const n = next.trim()
  if (!n) return p
  if (!p) return n
  if (isPlaceholder(p) && !isPlaceholder(n)) return n
  if (!isPlaceholder(p) && isPlaceholder(n)) return p
  if (p.includes(n)) return p
  if (n.includes(p)) return n
  return p + '\n' + n
}

export function RecordText({
  text,
  change,
  entries,
  currentId,
  onOpen,
}: {
  text: string
  change?: (s: string) => void
  entries?: Entry[]
  currentId?: string
  onOpen?: (e: Entry) => void
}) {
  if (!text) return null
  const ctx = entries && onOpen ? { entries, currentId, onOpen } : undefined
  const normalized = text.replace(/\n{3,}/g, '\n\n').trim()
  if (!normalized) return null

  // Merge repeated 【小节名】 headings cleanly while preserving order.
  const blocks: { label?: string; body: string }[] = []
  const byLabel = new Map<string, number>()
  for (const part of normalized.split(/\r?\n(?=【[^】\n]{1,80}】)/)) {
    const heading = part.match(/^【([^】\n]{1,80})】\s*/)
    const label = heading?.[1]
    if (label && /^第\s*\d+\s*页$/.test(label)) {
      byLabel.clear()
      blocks.push({ label, body: part.slice(heading![0].length).trim() })
      continue
    }
    const body = part.slice(heading?.[0].length ?? 0).trim()
    if (!body && !label) continue
    if (label && !label.startsWith('图鉴参考') && byLabel.has(label)) {
      const idx = byLabel.get(label)!
      blocks[idx].body = mergeSectionBody(blocks[idx].body, body)
    } else {
      if (label && !label.startsWith('图鉴参考')) byLabel.set(label, blocks.length)
      blocks.push({ label, body })
    }
  }

  // Hoist standalone pure-ability sections (e.g. 【补充说明】) into the main stat block.
  const hasMainStat = blocks.some((b) => !b.label && isStatBlock(b.body))
  let hoistedAbilities: { label: string; score: string; mod: string }[] = []
  const displayBlocks = hasMainStat
    ? blocks.filter((b) => {
        if (!b.label || hoistedAbilities.length) return true
        const ab = parsePureAbilities(b.body)
        if (ab) {
          hoistedAbilities = ab
          return false
        }
        return true
      })
    : blocks

  return displayBlocks.map(({ label, body }, i) => {
    const ref = label?.match(/^图鉴参考(?:\s*[·•]\s*(.+))?$/)
    const page = label?.match(/^第\s*(\d+)\s*页$/)
    if (ref) {
      return (
        <div key={i} className="record-block record-ref">
          <div className="record-ref-head">
            <LuBookMarked />
            <strong>图鉴参考</strong>
            {ref[1] && <span className="record-ref-source">{ref[1]}</span>}
          </div>
          {renderReference(body)}
        </div>
      )
    }
    const Icon = page ? LuBookOpen : label === '扮演参考' ? LuDrama : LuFileText
    return (
      <div key={i} className="record-block">
        {label && (
          <div className="record-heading">
            <Icon />
            {page ? '第 ' + page[1] + ' 页' : label}
          </div>
        )}
        {!label && isStatBlock(body) ? (
          renderStatBlock(body, hoistedAbilities)
        ) : parsePureAbilities(body) ? (
          <div className="record-stat-abilities">
            {parsePureAbilities(body)!.map((a) => (
              <div key={a.label}>
                <span>{a.label}</span>
                <strong>{a.score}</strong>
                <em>{a.mod}</em>
              </div>
            ))}
          </div>
        ) : !label && /(?:^|\n)(?:出处|翻译)\s/.test(body) ? (
          <div className="record-ref">
            <div className="record-ref-head">
              <LuBookMarked />
              <strong>图鉴参考</strong>
            </div>
            {renderReference(body)}
          </div>
        ) : /^(特性|动作|附赠动作|反应|传奇动作|巢穴动作)$/.test(label ?? '') ? (
          <div className="record-stat-rest">
            {body
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
              .map((line, idx) => renderRichLine(line, idx, ctx))}
          </div>
        ) : (
          hasMarkdown(body) ? (
            <TextMarkdown
              className="wiki-markdown"
              change={body === text ? change : undefined}
              text={body}
              render={(s, k) => linkify(s, ctx, k)}
            />
          ) : renderTextOrTables(body, ctx)
        )}
      </div>
    )
  })
}
