import { createContext, useContext, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuHistory, LuUndo2, LuX } from 'react-icons/lu'
import CharacterDialog from './CharacterDialog'
import { card, fieldInput, ghostBtn, goldBtn, iconBtn, scrim } from './characterStyles'
import type { ContentRefValue as Row } from './ContentBrowser'
import useDialogFocus from '../../hooks/useDialogFocus'

type Values = Record<string, unknown>
export type Mark = 'sold' | 'used'
type RecordItem = { row: Row; name: string; mark: Mark; at: number }
type Request = { index: number; name: string; mark: Mark; qty: number }
export const InventoryContext = createContext<{
  data: Values
  save: (patch: Values) => void
} | null>(null)
const labels = { sold: '已卖出', used: '已使用' }
const count = (row: Row) => Number(row._per?.qty ?? 1)
function quantity(row: Row, qty: number) {
  return { ...row, _per: { ...row._per, qty } }
}

export function useInventory(name: string, rows: Row[], reset: () => void) {
  const context = useContext(InventoryContext)
  const [view, setView] = useState<'history' | Request>()
  const key = '_history_' + name
  const records = (context?.data[key] || []) as RecordItem[]
  if (!context || (name !== 'equipment' && name !== 'magic_items')) return null
  const save = (next: Row[], history: RecordItem[]) => {
    context.save({ [name]: next, [key]: history })
    reset()
  }
  function archive(request: Request, qty: number) {
    const { index, name, mark } = request
    const row = rows[index]
    if (!row || count(row) < qty || qty < 1 || !Number.isInteger(qty)) return
    const next = rows.slice()
    if (qty === count(row)) next.splice(index, 1)
    else next[index] = quantity(row, count(row) - qty)
    save(next, [{ row: quantity(row, qty), name, mark, at: Date.now() }, ...records])
    setView(undefined)
  }
  return {
    records,
    view,
    open: () => setView('history'),
    close: () => setView(undefined),
    mark(index: number, title: string, mark: Mark) {
      const request = { index, name: title, mark, qty: count(rows[index]) }
      if (request.qty === 1) archive(request, 1)
      else setView(request)
    },
    archive,
    restore(index: number) {
      const row = records[index].row
      const next = rows.slice()
      const match = row._ref
        ? next.findIndex((r) => r._ref === row._ref)
        : next.findIndex(
            (r) => r._inline && JSON.stringify(quantity(r, 0)) === JSON.stringify(quantity(row, 0))
          )
      if (match < 0) next.push(row)
      else next[match] = quantity(next[match], count(next[match]) + count(row))
      save(
        next,
        records.filter((_, i) => i !== index)
      )
    },
  }
}
type Inventory = NonNullable<ReturnType<typeof useInventory>>
export function HistoryButton({
  inventory,
  title,
  readOnly,
}: {
  inventory: Inventory
  title: string
  readOnly: boolean
}) {
  return (
    <>
      <button
        type="button"
        className="inventory-history"
        aria-label={title + '记录'}
        onClick={inventory.open}
        title="查看已卖出和已使用的物品"
      >
        <LuHistory size={14} />
        记录{inventory.records.length ? ' ' + inventory.records.length : ''}
      </button>
      {inventory.view &&
        createPortal(
          <HistoryDialog inventory={inventory} title={title} readOnly={readOnly} />,
          document.body
        )}
    </>
  )
}
function HistoryDialog({
  inventory,
  title,
  readOnly,
}: {
  inventory: Inventory
  title: string
  readOnly: boolean
}) {
  const { view, records, close } = inventory
  const [qty, setQty] = useState('1')
  const ref = useRef<HTMLDivElement>(null)
  useDialogFocus(ref, { onClose: close })
  if (!view) return null
  const heading =
    view === 'history' ? title + '记录' : view.mark === 'sold' ? '标记卖出' : '标记使用'
  const amount = Number(qty)
  const valid = view !== 'history' && Number.isInteger(amount) && amount > 0 && amount <= view.qty
  return (
    <CharacterDialog title={heading} maxWidth={460} onClose={close}>
      {view === 'history' ? (
        records.length ? (
          records.map(({ name, mark, row, at }, i) => (
            <div
              key={at + '-' + i}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '10px 0',
                borderTop: i ? '1px solid var(--border)' : 'none',
              }}
            >
              <span
                style={{
                  fontSize: 12,
                  color: mark === 'sold' ? 'var(--gold)' : 'var(--text-dim)',
                  whiteSpace: 'nowrap',
                }}
              >
                {labels[mark]}
              </span>
              <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                {name} × {count(row)}
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {new Date(at).toLocaleString('zh-CN')}
                </div>
              </div>
              {!readOnly && (
                <button type="button" style={ghostBtn} onClick={() => inventory.restore(i)}>
                  <LuUndo2 size={13} />
                  恢复
                </button>
              )}
            </div>
          ))
        ) : (
          <div style={{ color: 'var(--text-muted)' }}>暂无卖出或使用记录</div>
        )
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <span>
            {view.name} × {view.qty}
          </span>
          <label style={{ display: 'grid', gap: 6, fontSize: 13, color: 'var(--text-dim)' }}>
            数量
            <input
              type="number"
              style={fieldInput}
              min={1}
              max={view.qty}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </label>
          {!valid && (
            <span role="alert" style={{ color: 'var(--danger)', fontSize: 13 }}>
              请输入 1 至 {view.qty} 的整数
            </span>
          )}
          {view.mark === 'sold' && (
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              仅记录卖出，钱币需单独调整。
            </span>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" style={ghostBtn} onClick={close}>
              取消
            </button>
            <button
              type="button"
              style={goldBtn}
              disabled={!valid || readOnly}
              onClick={() => inventory.archive(view, amount)}
            >
              {heading}
            </button>
          </div>
        </div>
      )}
    </CharacterDialog>
  )
}
