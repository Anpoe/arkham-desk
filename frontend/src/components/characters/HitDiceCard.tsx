import { useState, type ReactNode } from 'react'
import { LuCoffee, LuDices, LuMinus, LuPencil, LuPlus } from 'react-icons/lu'
import CharacterDialog from './CharacterDialog'
import { ghostBtn, goldBtn } from './characterStyles'
import './hitDice.css'

export function parseHitDiceTotal(raw: unknown): { total: number; sides: number } | null {
  const text = String(raw ?? '').trim()
  const match = /^(\d+)\s*d\s*(\d+)$/i.exec(text)
  if (!match) return null
  const total = Number(match[1])
  const sides = Number(match[2])
  if (!Number.isFinite(total) || !Number.isFinite(sides) || total <= 0 || sides <= 0) return null
  return { total, sides }
}

function parseSpent(raw: unknown, total: number): number {
  const text = String(raw ?? '').trim()
  if (!text) return 0
  const match = /^(\d+)(?:\s*d\s*\d+)?$/i.exec(text)
  if (!match) return 0
  return Math.min(total, Math.max(0, Number(match[1])))
}

interface HitDiceCardProps {
  totalRaw: unknown
  spentRaw: unknown
  currentHp: number
  maxHp: number | undefined
  conMod: number
  inline?: boolean
  editable: boolean
  onChange: (name: string, value: unknown) => void
  fallback: ReactNode
}

export default function HitDiceCard({
  totalRaw,
  spentRaw,
  currentHp,
  maxHp,
  conMod,
  inline = false,
  editable,
  onChange,
  fallback,
}: HitDiceCardProps) {
  const [editing, setEditing] = useState(false)
  const [restOpen, setRestOpen] = useState(false)
  const [spendCount, setSpendCount] = useState(1)
  const [rolls, setRolls] = useState<number[]>([])
  const [healInput, setHealInput] = useState('')

  const parsed = parseHitDiceTotal(totalRaw)
  if (!parsed || editing) {
    return (
      <>
        {fallback}
        {parsed && editing && (
          <button
            type="button"
            className="hit-dice-rest-btn"
            style={{ justifySelf: 'end', marginTop: 4 }}
            onClick={() => setEditing(false)}
          >
            完成
          </button>
        )}
      </>
    )
  }

  const { total, sides } = parsed
  const spent = parseSpent(spentRaw, total)
  const remaining = Math.max(0, total - spent)
  const writeSpent = (nextSpent: number) => {
    const clamped = Math.min(total, Math.max(0, nextSpent))
    onChange('hit_dice_spent', clamped > 0 ? `${clamped}d${sides}` : '')
  }

  const openRest = () => {
    setSpendCount(1)
    setRolls([])
    setHealInput('')
    setRestOpen(true)
  }

  const rollDice = () => {
    const nextRolls = Array.from(
      { length: spendCount },
      () => Math.floor(Math.random() * sides) + 1
    )
    const healed = nextRolls.reduce((sum, r) => sum + Math.max(0, r + conMod), 0)
    setRolls(nextRolls)
    setHealInput(String(healed))
  }

  const parsedHeal =
    healInput.trim() === '' ? null : Math.max(0, Math.trunc(Number(healInput) || 0))
  const nextHp =
    parsedHeal == null
      ? currentHp
      : maxHp != null && maxHp > 0
        ? Math.min(maxHp, currentHp + parsedHeal)
        : currentHp + parsedHeal

  return (
    <>
      <div className={inline ? 'hit-dice-card is-inline' : 'hit-dice-card'}>
        {!inline ? (
          <>
            <div className="hit-dice-head">
              <span className="hit-dice-title">
                <span className="hit-dice-die">d{sides}</span>
                {editable && (
                  <button
                    type="button"
                    className="hit-dice-edit-btn"
                    aria-label="手动编辑生命骰"
                    title="手动编辑生命骰"
                    onClick={() => setEditing(true)}
                  >
                    <LuPencil size={11} />
                  </button>
                )}
              </span>
              {editable && (
                <button
                  type="button"
                  className="hit-dice-rest-btn"
                  disabled={remaining <= 0}
                  title={remaining <= 0 ? '暂无可用生命骰' : '短休：消耗生命骰恢复生命值'}
                  onClick={openRest}
                >
                  <LuCoffee size={12} />
                  <span>短休</span>
                </button>
              )}
            </div>
            <div className="hit-dice-body">
              <div className="hit-dice-stepper" role="group" aria-label="剩余生命骰">
                <button
                  type="button"
                  className="hit-dice-step-btn"
                  aria-label="消耗一枚生命骰"
                  disabled={!editable || remaining <= 0}
                  onClick={() => writeSpent(spent + 1)}
                >
                  <LuMinus size={14} />
                </button>
                <output aria-label="剩余生命骰数量">
                  {remaining}
                  <small> / {total}</small>
                </output>
                <button
                  type="button"
                  className="hit-dice-step-btn"
                  aria-label="恢复一枚生命骰"
                  disabled={!editable || spent <= 0}
                  onClick={() => writeSpent(spent - 1)}
                >
                  <LuPlus size={14} />
                </button>
              </div>
            </div>
            <div className="box-caption hit-dice-caption">生命骰</div>
          </>
        ) : (
          <>
            <span className="hit-dice-title">
              <span>生命骰</span>
              <span className="hit-dice-die">d{sides}</span>
            </span>
            <div className="hit-dice-stepper" role="group" aria-label="剩余生命骰">
              <button
                type="button"
                className="hit-dice-step-btn"
                aria-label="消耗一枚生命骰"
                disabled={!editable || remaining <= 0}
                onClick={() => writeSpent(spent + 1)}
              >
                <LuMinus size={13} />
              </button>
              <output aria-label="剩余生命骰数量">
                {remaining}
                <small>/{total}</small>
              </output>
              <button
                type="button"
                className="hit-dice-step-btn"
                aria-label="恢复一枚生命骰"
                disabled={!editable || spent <= 0}
                onClick={() => writeSpent(spent - 1)}
              >
                <LuPlus size={13} />
              </button>
            </div>
            {editable && (
              <button
                type="button"
                className="hit-dice-rest-btn"
                disabled={remaining <= 0}
                title={remaining <= 0 ? '暂无可用生命骰' : '短休：消耗生命骰恢复生命值'}
                onClick={openRest}
              >
                <LuCoffee size={12} />
                <span>短休</span>
              </button>
            )}
          </>
        )}
      </div>

      {restOpen && (
        <CharacterDialog
          title="短休"
          description="消耗生命骰并恢复生命值（每枚恢复值自动加上体质调整值）"
          maxWidth={400}
          onClose={() => setRestOpen(false)}
        >
          {(close) => (
            <div className="short-rest-body">
              <div className="short-rest-stats">
                <span>
                  生命值{' '}
                  <strong>
                    {currentHp}
                    {maxHp != null && maxHp > 0 ? ` / ${maxHp}` : ''}
                  </strong>
                </span>
                <span>
                  剩余生命骰{' '}
                  <strong>
                    {remaining} / {total} (d{sides})
                  </strong>
                </span>
                <span>
                  体质调整{' '}
                  <strong>{conMod >= 0 ? `+${conMod}` : conMod}</strong>
                </span>
              </div>

              <div className="short-rest-row">
                <span>消耗数量</span>
                <div className="hit-dice-stepper" style={{ width: 124 }}>
                  <button
                    type="button"
                    className="hit-dice-step-btn"
                    aria-label="减少消耗数量"
                    disabled={spendCount <= 1}
                    onClick={() => {
                      setSpendCount((c) => Math.max(1, c - 1))
                      setRolls([])
                    }}
                  >
                    <LuMinus size={14} />
                  </button>
                  <output aria-label="计划消耗数量">{spendCount}</output>
                  <button
                    type="button"
                    className="hit-dice-step-btn"
                    aria-label="增加消耗数量"
                    disabled={spendCount >= remaining}
                    onClick={() => {
                      setSpendCount((c) => Math.min(remaining, c + 1))
                      setRolls([])
                    }}
                  >
                    <LuPlus size={14} />
                  </button>
                </div>
              </div>

              <div className="short-rest-row">
                <span>恢复数值</span>
                <div className="short-rest-roll-row" style={{ flex: 1, maxWidth: 210 }}>
                  <input
                    type="number"
                    min={0}
                    aria-label="恢复生命值"
                    placeholder="手填或掷骰"
                    value={healInput}
                    onChange={(e) => setHealInput(e.target.value)}
                  />
                  <button type="button" style={ghostBtn} onClick={rollDice}>
                    <LuDices size={14} />
                    掷骰
                  </button>
                </div>
              </div>

              {rolls.length > 0 && (
                <div className="short-rest-rolls">
                  骰点：{rolls.join(' + ')}
                  {conMod !== 0
                    ? `（每枚 ${conMod > 0 ? `+${conMod}` : conMod}）`
                    : ''}
                </div>
              )}

              <div className="short-rest-preview" aria-live="polite">
                <span>
                  恢复 <strong>+{parsedHeal ?? 0}</strong> HP
                </span>
                <span>
                  {currentHp} → <strong>{nextHp}</strong>
                  {maxHp != null && maxHp > 0 ? ` / ${maxHp}` : ''}
                </span>
              </div>

              <div className="short-rest-footer">
                <button type="button" style={ghostBtn} onClick={close}>
                  取消
                </button>
                <button
                  type="button"
                  style={goldBtn}
                  onClick={() => {
                    writeSpent(spent + spendCount)
                    if (parsedHeal != null && parsedHeal > 0) onChange('hp_current', nextHp)
                    close()
                  }}
                >
                  应用短休
                </button>
              </div>
            </div>
          )}
        </CharacterDialog>
      )}
    </>
  )
}
