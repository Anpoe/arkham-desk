import { LuPlus, LuTrash2 } from 'react-icons/lu'
import type { Entry } from './store'
import { MentionTextarea } from './MentionTextarea'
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
