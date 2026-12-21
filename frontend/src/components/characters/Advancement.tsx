import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import AmountCalcDialog, { CalcButton } from './AmountCalcDialog'
import { selectStyle } from './CharacterPlacement'

export const thresholds = [
  0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000,
  195000, 225000, 265000, 305000, 355000,
]
export const levelFor = (xp: number) => thresholds.filter((min) => xp >= min).length

type Props = {
  data: Record<string, unknown>
  readOnly?: boolean
  applyPatch: (patch: Record<string, unknown>) => void
}

export default function Advancement({ data, readOnly, applyPatch }: Props) {
  const { t } = useTranslation()
  const auto = data._advancement === 'xp'
  const level = Math.min(20, Math.max(1, Math.trunc(Number(data.level) || 1)))
  const xp = Math.max(0, Math.trunc(Number(data.xp) || 0))
  function change(mode: string) {
    if (mode === 'milestone') return applyPatch({ _advancement: mode })
    const initial = xp || thresholds[level - 1]
    const target = levelFor(initial)
    if (
      target !== level &&
      !window.confirm(t('advancement.confirm', { level, target, xp: initial }))
    )
      return
    applyPatch({ _advancement: mode, xp: initial, level: target })
  }
  return (
    <select
      className="advancement-mode"
      style={selectStyle}
      disabled={readOnly}
      aria-label={t('advancement.mode')}
      title={t('advancement.help')}
      value={auto ? 'xp' : 'milestone'}
      onChange={(e) => change(e.target.value)}
    >
      <option value="milestone">{t('advancement.manual')}</option>
      <option value="xp">{t('advancement.auto')}</option>
    </select>
  )
}

export function ExperienceProgress({
  xp,
  readOnly,
  onCommit,
}: {
  xp: number
  readOnly?: boolean
  onCommit: (value: number) => void
}) {
  const { t } = useTranslation()
  const [calcOpen, setCalcOpen] = useState(false)
  const current = levelFor(xp)
  const next = thresholds[current]
  const commit = (value: number) => {
    const target = levelFor(value)
    if (
      target < current &&
      !window.confirm(t('advancement.confirm', { level: current, target, xp: value }))
    ) {
      return false
    }
    onCommit(value)
    return true
  }
  return (
    <div className="profession-xp">
      <label title={t('advancement.input')}>
        <span>{t('advancement.total')}</span>
        <span className="calc-input-wrap">
          <input
            aria-label={t('advancement.input')}
            type="number"
            min={0}
            max={Number.MAX_SAFE_INTEGER}
            step={1}
            readOnly={readOnly}
            defaultValue={xp}
            key={xp}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = String(xp)
                e.currentTarget.blur()
              }
            }}
            onBlur={(e) => {
              const field = e.currentTarget
              const value = field.valueAsNumber
              if (!field.validity.valid || !Number.isSafeInteger(value) || value === xp) {
                field.value = String(xp)
                return
              }
              if (!commit(value)) field.value = String(xp)
            }}
          />
          {!readOnly && (
            <CalcButton
              iconOnly
              label="计算"
              title="经验加减计算器"
              onClick={() => setCalcOpen(true)}
            />
          )}
        </span>
      </label>
      {calcOpen && (
        <AmountCalcDialog
          title="经验计算"
          targets={[{ key: 'xp', label: t('advancement.total'), current: xp }]}
          unit="XP"
          presets={[100, 250, 500, 1000]}
          previewNote={(nextXp) => {
            const nextLevel = levelFor(nextXp)
            if (nextLevel > current) return `升至 ${nextLevel} 级`
            if (nextLevel < current) return `降至 ${nextLevel} 级`
            return null
          }}
          onApply={(_, nextValue) => commit(nextValue)}
          onClose={() => setCalcOpen(false)}
        />
      )}
      <div className="profession-track">
        <div>
          <strong>
            {next ? t('advancement.next', { level: current + 1 }) : t('advancement.max')}
          </strong>
          <span>
            {next
              ? t('advancement.remaining', { amount: (next - xp).toLocaleString() })
              : xp.toLocaleString() + ' XP'}
          </span>
        </div>
        <progress
          aria-label={t('advancement.progress')}
          max={next ? next - thresholds[current - 1] : 1}
          value={next ? xp - thresholds[current - 1] : 1}
        />
      </div>
    </div>
  )
}
