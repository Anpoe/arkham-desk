import TextMarkdown from '../TextMarkdown'
import { linkScope, referenceHints, relatedTerms } from './termMatching'
import { SheetFormulaContext } from './sheetFormulaContext'
import { useContext, useCallback, useSyncExternalStore, useState } from 'react'
import { cachedTerms, retainTerms, type Term } from './termIndex'
import TermDialog from './TermDialog'
export type { Index, Term } from './termIndex'

function readTable(lines: string[], start: number) {
  const rows: string[][] = []
  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line.includes('|') || line.includes('||') || line.includes('\\|')) break
    const cells = line
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((cell) => cell.trim())
    if (cells.length < 2 || cells.some((cell) => !cell)) break
    rows.push(cells)
  }
  const header = rows[0]
  if (!header || rows.length < 3 || rows.some((row) => row.length !== header.length)) return
  const separator = rows[1].every((cell) => /^:?-{3,}:?$/.test(cell))
  if (
    !separator &&
    (!header.some((cell) => /\p{L}/u.test(cell)) ||
      header.some((cell) => cell.length > 32 || /[。！？；]/.test(cell)) ||
      /^\d+(?:[-–]\d+)?$/.test(header[0]))
  )
    return
  return { header, rows: rows.slice(separator ? 2 : 1), length: rows.length }
}

export default function DetailText({
  body,
  schemaId,
  ownName,
  source = {},
}: {
  body: string
  schemaId?: string
  ownName: string
  source?: Record<string, unknown>
}) {
  const [choices, setChoices] = useState<Term[]>()
  const subscribe = useCallback(
    (notify: () => void) => (schemaId ? retainTerms(schemaId, notify) : () => {}),
    [schemaId]
  )
  const index = useSyncExternalStore(subscribe, () =>
    schemaId ? cachedTerms(schemaId) : undefined
  )
  const scope = linkScope(source, useContext(SheetFormulaContext))
  const hints = referenceHints(source)
  const aliases = [...hints.keys()]
    .filter((n) => !index?.names.has(n))
    .sort((a, b) => b.length - a.length)
  function renderLine(line: string) {
    const linked = new Set<string>()
    const parts = []
    let start = 0
    const plain = (end: number) =>
      line
        .slice(start, end)
        .split(/(\d+(?:d\d+|尺|分钟|小时|回合|次|级|点|轮))/g)
        .map((part, j) =>
          j % 2 ? (
            <strong key={j} style={{ color: 'var(--gold)' }}>
              {part}
            </strong>
          ) : (
            part
          )
        )
    if (index)
      for (let i = 0; i < line.length; i++) {
        const alias = aliases.find((n) => line.startsWith(n, i))
        const normal = index.prefixes
          .get(line.slice(i, i + 2))
          ?.find(
            (n) =>
              line.startsWith(n, i) &&
              !(/[a-z0-9]/i.test(n[0]) && /[a-z0-9]/i.test(line[i - 1] || '')) &&
              !(/[a-z0-9]$/i.test(n) && /[a-z0-9]/i.test(line[i + n.length] || ''))
          )
        const name = alias && alias.length > (normal?.length || 0) ? alias : normal
        if (!name) continue
        const matches = relatedTerms(
          index.names,
          name,
          scope,
          line.slice(Math.max(0, i - 10), i),
          line.slice(i + name.length),
          hints.get(name)
        )
        if (name !== ownName && !linked.has(name) && matches.length) {
          linked.add(name)
          parts.push(
            plain(i),
            <button
              key={i}
              type="button"
              className="detail-term"
              aria-haspopup="dialog"
              onClick={(e) => {
                e.stopPropagation()
                setChoices(matches)
              }}
            >
              {name}
            </button>
          )
          start = i + name.length
        }
        i += name.length - 1
      }
    parts.push(plain(line.length))
    const label = line.trim()
    return { parts, standalone: label.length <= 16 && linked.has(label) }
  }

  if (
    /^(?:#{1,6}\s|> |[-*+] |\d+\. |\x60\x60\x60|~~~|---$)|(?:\*[^*\n]+\*|~~.+~~|\[.+?\]\(.+?\)|\x60[^\x60]+\x60|(?:^|\s)_[^_]+_)/m.test(
      body
    )
  )
    return <TextMarkdown text={body} className="wiki-markdown" />
  const raw = body.split(/\n+/)
  const lines = raw.map((line) => (line.includes('|') ? null : renderLine(line)))
  const blocks = []
  for (let i = 0; i < lines.length;) {
    const table = raw[i].includes('|') && !raw[i - 1]?.includes('|') ? readTable(raw, i) : undefined
    if (table) {
      const compact = table.rows.every((row) => row.every((cell) => cell.length <= 12))
      blocks.push(
        <div className="detail-table-scroll" key={i}>
          <table className={compact ? 'detail-table compact' : 'detail-table'}>
            <thead>
              <tr>
                {table.header.map((cell, k) => (
                  <th key={k} scope="col">
                    {renderLine(cell).parts}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, j) => (
                <tr key={j}>
                  {row.map((cell, k) => (
                    <td key={k}>{renderLine(cell).parts}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      i += table.length
      continue
    }
    let end = i
    while (lines[end]?.standalone) end++
    const margin = i ? '0.55em 0 0' : 0
    if (end - i >= 2) {
      blocks.push(
        <ul key={i} className="detail-term-list" style={{ margin }}>
          {lines.slice(i, end).map((line, j) => (
            <li key={j}>{line?.parts}</li>
          ))}
        </ul>
      )
      i = end
    } else {
      blocks.push(
        <p key={i} style={{ margin }}>
          {(lines[i] ?? renderLine(raw[i])).parts}
        </p>
      )
      i++
    }
  }
  return (
    <>
      {blocks}
      {choices && schemaId && index && (
        <TermDialog
          choices={choices}
          schemaId={schemaId}
          index={index}
          close={() => setChoices(undefined)}
        />
      )}
    </>
  )
}
