import { useId, useState } from 'react'
import { Trial } from './RollTrial'
import { CopyTable } from './CopyTable'
import { LuPlus, LuTrash2, LuColumns3 } from 'react-icons/lu'
import type { Entry } from './store'
import { MentionTextarea } from './MentionTextarea'
type TableRow = { roll: string; result: string; note: string }

export function parseRandomTable(text: string): {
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
    } else if (!inTable || t) {
      introLines.push(line)
    }
  }
  let dieLabel = 'd6'
  let rows: TableRow[] = []
  if (rawTable.length) {
    const [head, ...rest] = rawTable
    dieLabel = head[0] ?? ''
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
  const header = `| ${dieLabel} | 结果 | 说明 |`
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
  global,
}: {
  text: string
  change: (text: string) => void
  entries?: Entry[]
  currentId?: string
  global?: boolean
}) {
  const presetId = useId()
  const [notes, showNotes] = useState(false)
  const parsed = parseRandomTable(text)
  const { intro, dieLabel, rows } = parsed

  const unsafe = text.split(/\r?\n/).some((line) => {
    const t = line.trim()
    return t.startsWith('|') && (!t.endsWith('|') || t.split('|').length > 5)
  })
  if (unsafe)
    return (
      <div className="rt-stack">
        <span role="alert">列数或分隔符异常，请在原文中核对点数、结果和说明。</span>
        <textarea
          aria-label="随机表原文"
          rows={10}
          value={text}
          onChange={(e) => change(e.target.value)}
        />
      </div>
    )
  const resizeRows = (count: number, nextDie?: string) => {
    const n = Math.max(1, Math.min(100, count))
    const nextRows = Array.from({ length: n }, (_, i) =>
      rows[i] ? rows[i] : { roll: String(i + 1), result: '', note: '' }
    )
    change(serializeRandomTable(intro, nextDie ?? dieLabel, nextRows))
  }

  return (
    <div
      className={'rt-editor fade-in' + (notes || rows.some((row) => row.note) ? ' rt-notes' : '')}
    >
      <div className="folio-table-controls">
        <label className="folio-table-count">
          骰式
          <input
            className="rt-formula"
            list={presetId}
            aria-label="骰式"
            placeholder="2D6"
            value={dieLabel}
            onChange={(e) => change(serializeRandomTable(intro, e.target.value, rows))}
          />
        </label>
        <datalist id={presetId}>
          {[...DIE_OPTIONS, 100].map((n) => (
            <option key={n} value={'d' + n} />
          ))}
          <option value="2D6" />
        </datalist>
        <label className="folio-table-count">
          行数
          <input
            type="number"
            aria-label="自定义行数"
            min={1}
            max={100}
            key={rows.length}
            defaultValue={rows.length}
            onBlur={(e) => {
              const v = Math.trunc(Number(e.target.value))
              if (
                v >= 1 &&
                v <= 100 &&
                v !== rows.length &&
                (v > rows.length || confirm('删除超出行数的内容？'))
              )
                resizeRows(v)
              else e.target.value = String(rows.length)
            }}
          />
        </label>
        <button
          className="rt-note-toggle"
          type="button"
          aria-pressed={notes || rows.some((row) => !!row.note)}
          onClick={() => showNotes(!notes)}
          disabled={rows.some((row) => !!row.note)}
          title="显示说明列"
          aria-label="显示说明列"
        >
          <LuColumns3 />
          <span className="rt-copy">说明列</span>
        </button>
        {!global && <CopyTable change={change} hasContent={!!text.trim()} />}
        <Trial key={text} text={text} />
      </div>
      <label className="folio-section-field">
        <MentionTextarea
          entries={entries}
          currentId={currentId}
          aria-label="表格说明"
          placeholder="适用场景或触发条件（可选）"
          rows={1}
          value={intro}
          onChange={(v) => change(serializeRandomTable(v, dieLabel, rows))}
        />
      </label>
      <div className="rt-rows">
        <div className="rt-head">
          <span>点数</span>
          <span>结果</span>
          <span>说明</span>
          <span />
        </div>
        {rows.map((row, i) => (
          <div key={i} className="rt-row">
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
              placeholder="—"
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
      <button
        type="button"
        onClick={() =>
          change(
            serializeRandomTable(intro, dieLabel, [
              ...rows,
              {
                roll: String((Number(rows.at(-1)?.roll.match(/[0-9]+$/)?.[0]) || rows.length) + 1),
                result: '',
                note: '',
              },
            ])
          )
        }
      >
        <LuPlus />
        添加行
      </button>
    </div>
  )
}
