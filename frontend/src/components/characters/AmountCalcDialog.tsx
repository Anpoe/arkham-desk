import { useRef, useState } from 'react'
import { LuCalculator, LuMinus, LuPlus } from 'react-icons/lu'
import CharacterDialog from './CharacterDialog'
import { ghostBtn, goldBtn } from './characterStyles'
import './amountCalc.css'

export interface CalcTarget {
  key: string
  label: string
  current: number
}

/**
 * Safely evaluates simple arithmetic (+, -, *, /, parentheses) without eval.
 * Returns null if the expression is empty, malformed, or non-finite.
 */
export function evaluateCalcExpression(raw: string): number | null {
  const src = raw.replaceAll(',', '').replaceAll('，', '').trim()
  if (!src) return null
  if (!/^[\d+\-*/().\s]+$/.test(src)) return null
  let pos = 0

  const skip = () => {
    while (pos < src.length && /\s/.test(src[pos])) pos++
  }

  const parseExpr = (): number | null => {
    let left = parseTerm()
    if (left == null) return null
    for (;;) {
      skip()
      const op = src[pos]
      if (op !== '+' && op !== '-') return left
      pos++
      const right = parseTerm()
      if (right == null) return null
      left = op === '+' ? left + right : left - right
    }
  }

  const parseTerm = (): number | null => {
    let left = parseFactor()
    if (left == null) return null
    for (;;) {
      skip()
      const op = src[pos]
      if (op !== '*' && op !== '/') return left
      pos++
      const right = parseFactor()
      if (right == null || (op === '/' && right === 0)) return null
      left = op === '*' ? left * right : left / right
    }
  }

  const parseFactor = (): number | null => {
    skip()
    if (src[pos] === '+') {
      pos++
      return parseFactor()
    }
    if (src[pos] === '-') {
      pos++
      const val = parseFactor()
      return val == null ? null : -val
    }
    if (src[pos] === '(') {
      pos++
      const val = parseExpr()
      skip()
      if (val == null || src[pos] !== ')') return null
      pos++
      return val
    }
    const start = pos
    while (pos < src.length && /[\d.]/.test(src[pos])) pos++
    if (start === pos) return null
    const num = Number(src.slice(start, pos))
    return Number.isFinite(num) ? num : null
  }

  const result = parseExpr()
  skip()
  if (result == null || pos !== src.length || !Number.isFinite(result)) return null
  return Math.trunc(result)
}

interface CalcButtonProps {
  label: string
  onClick: () => void
  title?: string
  iconOnly?: boolean
}

export function CalcButton({ label, onClick, title, iconOnly = false }: CalcButtonProps) {
  return (
    <button
      type="button"
      className={iconOnly ? 'calc-trigger is-icon' : 'calc-trigger'}
      aria-label={title ?? label}
      title={title ?? label}
      onClick={onClick}
    >
      <LuCalculator size={iconOnly ? 15 : 13} />
      {!iconOnly && <span>{label}</span>}
    </button>
  )
}

interface AmountCalcDialogProps {
  title: string
  targets: CalcTarget[]
  defaultTarget?: string
  unit?: string
  presets?: number[]
  previewNote?: (next: number, current: number, targetKey: string) => string | null
  onApply: (targetKey: string, nextValue: number) => boolean | void
  onClose: () => void
}

export default function AmountCalcDialog({
  title,
  targets,
  defaultTarget,
  unit = '',
  presets = [],
  previewNote,
  onApply,
  onClose,
}: AmountCalcDialogProps) {
  const [selectedKey, setSelectedKey] = useState(defaultTarget ?? targets[0]?.key ?? '')
  const [expr, setExpr] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const target = targets.find((t) => t.key === selectedKey) ?? targets[0]
  const current = target ? Math.max(0, Math.trunc(target.current || 0)) : 0
  const parsed = evaluateCalcExpression(expr)
  const invalid = expr.trim().length > 0 && parsed == null
  const amount = parsed ?? 0
  const previewAdd = Math.max(0, current + amount)
  const note =
    target && parsed != null && previewNote ? previewNote(previewAdd, current, target.key) : null

  const applyWith = (delta: number, close: () => void) => {
    if (!target || parsed == null) return
    const next = Math.max(0, current + delta)
    const ok = onApply(target.key, next)
    if (ok !== false) close()
  }

  return (
    <CharacterDialog
      title={title}
      description={
        target
          ? `当前 ${target.label}：${current.toLocaleString()}${unit ? ' ' + unit : ''}`
          : undefined
      }
      maxWidth={420}
      initialFocusRef={inputRef}
      onClose={onClose}
    >
      {(close) => (
        <div className="amount-calc-body">
          {targets.length > 1 && (
            <div className="amount-calc-targets" role="group" aria-label="选择目标">
              {targets.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="amount-calc-target"
                  aria-pressed={item.key === target?.key}
                  onClick={() => setSelectedKey(item.key)}
                >
                  <span>{item.label}</span>
                  <small>{Math.max(0, Math.trunc(item.current || 0)).toLocaleString()}</small>
                </button>
              ))}
            </div>
          )}

          <div className="amount-calc-field">
            <label htmlFor="amount-calc-input">增减数值（支持表达式，如 350+150-80）</label>
            <input
              ref={inputRef}
              id="amount-calc-input"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="例如 300 或 120+80"
              value={expr}
              onChange={(e) => setExpr(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && parsed != null) {
                  e.preventDefault()
                  applyWith(parsed, close)
                }
              }}
            />
          </div>

          {presets.length > 0 && (
            <div className="amount-calc-presets" role="group" aria-label="快捷数值">
              {presets.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="amount-calc-preset"
                  onClick={() => {
                    const nextVal = parsed == null ? n : parsed + n
                    setExpr(String(nextVal))
                    inputRef.current?.focus()
                  }}
                >
                  {n > 0 ? `+${n}` : String(n)}
                </button>
              ))}
            </div>
          )}

          <div className="amount-calc-preview" aria-live="polite">
            {invalid ? (
              <span className="amount-calc-error">无法解析表达式，请检查输入</span>
            ) : (
              <>
                <span>
                  {current.toLocaleString()} {amount < 0 ? '−' : '+'}{' '}
                  {Math.abs(amount).toLocaleString()} ={' '}
                </span>
                <strong>
                  {previewAdd.toLocaleString()}
                  {unit ? ' ' + unit : ''}
                </strong>
                {note && <span className="amount-calc-note">{note}</span>}
              </>
            )}
          </div>

          <div className="amount-calc-footer">
            <button type="button" style={ghostBtn} onClick={close}>
              取消
            </button>
            <button
              type="button"
              style={ghostBtn}
              disabled={parsed == null}
              onClick={() => applyWith(-Math.abs(amount), close)}
            >
              <LuMinus size={14} />
              扣除
            </button>
            <button
              type="button"
              style={goldBtn}
              disabled={parsed == null}
              onClick={() => applyWith(Math.abs(amount), close)}
            >
              <LuPlus size={14} />
              增加
            </button>
          </div>
        </div>
      )}
    </CharacterDialog>
  )
}

export function CoinCalcControl({
  targets,
  defaultTarget,
  onApply,
}: {
  targets: CalcTarget[]
  defaultTarget?: string
  onApply: (key: string, nextValue: number) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <CalcButton label="计算" title="钱币加减计算器" onClick={() => setOpen(true)} />
      {open && (
        <AmountCalcDialog
          title="钱币计算"
          targets={targets}
          defaultTarget={defaultTarget}
          presets={[10, 50, 100, -10, -50]}
          onApply={onApply}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
