import { useState, type ReactNode } from 'react'
import { LuMinus, LuPlus } from 'react-icons/lu'
import './mobileHpCard.css'

interface MobileHpCardProps {
  currentHp: number
  tempHp: number
  baseMaxHp: number
  tempMaxDelta: number
  effectiveMaxHp: number
  editable: boolean
  onChange: (name: string, value: unknown) => void
  children: ReactNode
  compact?: { less: string; more: string }
}

export default function MobileHpCard({
  currentHp,
  tempHp,
  tempMaxDelta,
  effectiveMaxHp,
  editable,
  onChange,
  children,
  compact,
}: MobileHpCardProps) {
  const [editing, setEditing] = useState(false)
  const pct = effectiveMaxHp > 0 ? Math.min(100, Math.round((currentHp / effectiveMaxHp) * 100)) : 0
  const tmpPct =
    effectiveMaxHp > 0 ? Math.min(100 - pct, Math.round((tempHp / effectiveMaxHp) * 100)) : 0
  const status =
    currentHp <= 0
      ? { key: 'down', label: '濒危' }
      : pct <= 30
        ? { key: 'low', label: '重伤' }
        : pct <= 60
          ? { key: 'mid', label: '轻伤' }
          : { key: 'high', label: '健康' }

  const atMin = currentHp <= 0 && tempHp <= 0
  const atMax = effectiveMaxHp > 0 && currentHp >= effectiveMaxHp

  const adjust = (delta: number) => {
    if (!editable) return
    if (delta < 0 && tempHp > 0) {
      const absorb = Math.min(tempHp, -delta)
      onChange('hp_temp', tempHp - absorb)
      const overflow = -delta - absorb
      if (overflow > 0) onChange('hp_current', Math.max(0, currentHp - overflow))
      return
    }
    let next = Math.max(0, currentHp + delta)
    if (delta > 0 && effectiveMaxHp > 0) next = Math.min(effectiveMaxHp, next)
    onChange('hp_current', next)
  }

  return (
    <div className="hp-hero-card" data-status={status.key}>
      <div className="hp-hero-top" hidden={!!compact && (!editable || !effectiveMaxHp)}>
        {!compact && (
          <div className="hp-vital-head">
            <span className="hp-vital-badges">
              <span className="hp-vital-pill">
                <span className="hp-vital-dot" aria-hidden="true" />
                {status.label}
              </span>
              {tempHp > 0 && <span className="hp-vital-shield">+{tempHp} 临时</span>}
              {tempMaxDelta !== 0 && (
                <span className="hp-hero-delta">
                  上限{tempMaxDelta > 0 ? `+${tempMaxDelta}` : tempMaxDelta}
                </span>
              )}
            </span>
            <span className="hp-hero-actions">
              <span className="hp-vital-num">{effectiveMaxHp > 0 ? `${pct}%` : '—'}</span>
            </span>
          </div>
        )}
        <div className="hp-vital-track" aria-hidden="true">
          <div className="hp-vital-fill" style={{ width: `${pct}%` }} />
          {tempHp > 0 && tmpPct > 0 && (
            <div className="hp-vital-temp" style={{ width: `${tmpPct}%` }} />
          )}
        </div>
      </div>

      <div className="hp-hero-main">
        <button
          type="button"
          className="hp-hero-btn"
          aria-label={compact?.less ?? (tempHp > 0 ? '扣除临时生命值' : '减少当前生命值')}
          disabled={!editable || atMin}
          onClick={() => adjust(-1)}
        >
          <LuMinus size={17} />
        </button>
        {compact ? (
          children
        ) : (
          <button
            type="button"
            className="hp-hero-readout"
            aria-label="编辑生命值明细"
            aria-expanded={editing}
            onClick={() => editable && setEditing((v) => !v)}
          >
            <strong>{currentHp}</strong>
            <span>/ {effectiveMaxHp > 0 ? effectiveMaxHp : '—'}</span>
          </button>
        )}
        <button
          type="button"
          className="hp-hero-btn"
          aria-label={compact?.more ?? '增加当前生命值'}
          disabled={!editable || atMax}
          onClick={() => adjust(1)}
        >
          <LuPlus size={17} />
        </button>
      </div>

      {!compact && (
        <div className="hp-hero-fold" data-open={editing} inert={!editing}>
          <div>
            <div className="hp-hero-fields">{children}</div>
          </div>
        </div>
      )}
    </div>
  )
}
