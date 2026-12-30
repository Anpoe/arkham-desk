import { adjustVitals } from '../combatData'
import useExitPresence from '../../../hooks/useExitPresence'
import AnchoredPopover from '../../campaigns/AnchoredPopover'
import { useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { LuShield, LuFootprints, LuPlus, LuCheck, LuX, LuHeart } from 'react-icons/lu'
import CompactNumber from '../../characters/CompactNumber'
import MobileHpCard from '../../characters/MobileHpCard'
import InlineText from './InlineText'
import type { Combatant } from '../types'
import ItemQuantity from '../../campaigns/ItemQuantity'
import SegmentControl from '../../campaigns/SegmentControl'
import {
  LuEyeOff,
  LuHeartHandshake,
  LuEarOff,
  LuBatteryLow,
  LuGhost,
  LuGrab,
  LuBan,
  LuBlend,
  LuZapOff,
  LuMountain,
  LuFlaskConical,
  LuMoveDown,
  LuLink,
  LuOrbit,
  LuMoon,
  LuSwords,
  LuHeartPulse,
  LuPencilLine,
  LuHourglass,
  LuNotebookPen,
  LuSparkles,
} from 'react-icons/lu'
import './combatVitals.css'

import { effects, readEffects, pack, activeEffects, effectName } from '../effects'
import { goldBtn } from '../../characters/characterStyles'
const symbols: Record<string, typeof LuHeart> = {
  blinded: LuEyeOff,
  charmed: LuHeartHandshake,
  deafened: LuEarOff,
  exhaustion: LuBatteryLow,
  frightened: LuGhost,
  grappled: LuGrab,
  incapacitated: LuBan,
  invisible: LuBlend,
  paralyzed: LuZapOff,
  petrified: LuMountain,
  poisoned: LuFlaskConical,
  prone: LuMoveDown,
  restrained: LuLink,
  stunned: LuOrbit,
  unconscious: LuMoon,
}
export default function CombatantVitals({
  entry,
  save,
}: {
  entry: Combatant
  save: (patch: Partial<Combatant>) => void
}) {
  const { t } = useTranslation()
  const [open, show] = useState<'hp' | 'effects'>()
  const hpVisible = useExitPresence(open === 'hp'),
    fxVisible = useExitPresence(open === 'effects')
  const hpButton = useRef<HTMLButtonElement>(null)
  const fxButton = useRef<HTMLButtonElement>(null)
  const [delta, setDelta] = useState('')
  const [selected, pick] = useState('')
  const [custom, rename] = useState('')
  const [rounds, setRounds] = useState('')
  const noteDraft = useRef<string | undefined>(undefined)
  const active = activeEffects(entry.conditions)
  const key = custom.trim() ? '@' + custom.trim() : selected
  function select(k: string) {
    noteDraft.current = undefined
    pick(k.startsWith('@') ? '' : k)
    rename(k.startsWith('@') ? k.slice(1) : '')
    const row = active.find(([id]) => id === k)
    setRounds(row?.[1] ? String(row[1] - row[2]) : '')
    show('effects')
  }
  const rows = readEffects(entry.conditions)
  const next = rows.filter(([id]) => id !== key)
  next.push([key, Number(rounds), 0])
  // Reclaim the oldest expired timers first if this panel runs out of room.
  const exceedsLimit = () => pack(next.map(([id, n]) => [id, n, n ? 9999 : 0])).length > 350
  while (exceedsLimit()) {
    const expired = next.findIndex(([, n, i]) => n > 0 && i >= n)
    if (expired < 0) break
    next.splice(expired, 1)
  }
  const tooLong = exceedsLimit()
  const updating = active.some(([id]) => id === key)
  function apply() {
    if (!key || tooLong || (rounds && Number(rounds) < 1)) return
    save({ conditions: pack(next), note: noteDraft.current ?? entry.note })
    show(undefined)
  }
  const temp = entry.temp_hp ?? 0
  const hp = entry.hp ?? 0,
    max = entry.max_hp ?? 0
  return (
    <div className="enc-vitals">
      <div className="enc-read">
        {entry.ac != null && (
          <span title={t('desk.armor')}>
            <LuShield />
            AC {entry.ac}
          </span>
        )}
        {entry.speed && (
          <span>
            <LuFootprints />
            {entry.speed}
          </span>
        )}
        {entry.reference && <small>{entry.reference}</small>}
      </div>
      <div className="enc-meter">
        <MobileHpCard
          currentHp={hp}
          effectiveMaxHp={max}
          baseMaxHp={max}
          tempHp={temp}
          tempMaxDelta={0}
          editable={entry.hp != null}
          compact={{
            less: t('desk.hurt') + ' · ' + entry.name,
            more: t('desk.heal') + ' · ' + entry.name,
          }}
          onChange={(field, value) =>
            save(field === 'hp_temp' ? { temp_hp: Number(value) } : { hp: Number(value) })
          }
        >
          <label>
            <LuHeart size={14} aria-hidden="true" />
            HP<span className="sr-only">{entry.name}</span>
            <CompactNumber
              value={entry.hp}
              min={0}
              max={9999}
              style={{ width: 48, padding: '4px 5px', fontSize: 14 }}
              onChange={(n) => save({ hp: n })}
            />
          </label>
          {max > 0 && <span>/ {max}</span>}
        </MobileHpCard>
        {entry.hp != null && (
          <label className="enc-line">
            {t('desk.tempHp')}
            <CompactNumber
              value={temp}
              min={0}
              max={9999}
              style={{ width: 48 }}
              onChange={(n) => save({ temp_hp: n ?? 0 })}
            />
          </label>
        )}
      </div>
      {entry.hp != null && (
        <button
          className="enc-trigger"
          type="button"
          ref={hpButton}
          aria-expanded={open === 'hp'}
          aria-haspopup="dialog"
          onClick={() => show(open === 'hp' ? undefined : 'hp')}
        >
          <LuHeart size={14} />
          {t('desk.delta')}
        </button>
      )}
      <button
        className="enc-trigger"
        type="button"
        ref={fxButton}
        aria-expanded={open === 'effects'}
        aria-haspopup="dialog"
        onClick={() => (open === 'effects' ? show(undefined) : select(''))}
      >
        <LuPlus size={14} />
        {t('desk.addEffect')}
      </button>
      {active.length > 0 && (
        <div className="enc-tags">
          {active.map(([k, n, i]) => (
            <span className="enc-chip" key={k}>
              <button type="button" onClick={() => select(k)}>
                {effectName(k, t)}
                {n > 0 && <b>{t(n - i === 1 ? 'desk.fxOne' : 'desk.fxLeft', { n: n - i })}</b>}
              </button>
              <button
                type="button"
                aria-label={t('desk.removeEffect') + ' ' + effectName(k, t)}
                onClick={() => save({ conditions: pack(rows.filter(([id]) => id !== k)) })}
              >
                <LuX size={14} />
              </button>
            </span>
          ))}
        </div>
      )}
      {hpVisible && (
        <AnchoredPopover
          closing={open !== 'hp'}
          anchorRef={hpButton}
          label={t('desk.delta')}
          className="enc-popup enc-adjust"
          onClose={() => show(undefined)}
          width={316}
        >
          <div className="enc-pop-title">
            <LuHeart />
            <strong>{entry.name}</strong>
            <span>
              HP {hp}
              {max > 0 ? ' / ' + max : ''}
            </span>
          </div>
          <ItemQuantity
            value={delta}
            onChange={setDelta}
            label={t('desk.points')}
            placeholder="0"
            max={9999}
          />
          <div className="enc-hp-actions">
            {[-1, 1].map((sign) => (
              <button
                key={sign}
                type="button"
                disabled={
                  !Number(delta) || (sign > 0 && hp >= (max || 9999)) || (sign < 0 && !hp && !temp)
                }
                className={sign < 0 ? 'enc-hurt' : 'enc-heal'}
                onClick={() => {
                  save(adjustVitals(hp, temp, max, sign * Number(delta)))
                  setDelta('')
                  show(undefined)
                }}
              >
                {sign < 0 ? <LuSwords /> : <LuHeartPulse />}
                {t(sign < 0 ? 'desk.damage' : 'desk.healing')}
                {Number(delta) > 0 && (
                  <span aria-hidden="true">
                    → {adjustVitals(hp, temp, max, sign * Number(delta)).hp}
                  </span>
                )}
              </button>
            ))}
          </div>
        </AnchoredPopover>
      )}
      {fxVisible && (
        <AnchoredPopover
          closing={open !== 'effects'}
          anchorRef={fxButton}
          label={t('desk.addEffect')}
          width={390}
          className="enc-popup enc-effects"
          maxHeight={Math.min(480, window.innerHeight - 24)}
          onClose={() => show(undefined)}
        >
          <div className="enc-pop-title">
            <LuSparkles />
            <strong>{entry.name}</strong>
            <span>{key ? effectName(key, t) : t('desk.addEffect')}</span>
          </div>
          <div className="enc-grid">
            {effects.map((k) => {
              const Icon = symbols[k] ?? LuSparkles
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={selected === k}
                  onClick={() => select(k)}
                >
                  <Icon aria-hidden="true" />
                  {active.some(([id]) => id === k) && <LuCheck className="enc-applied" size={12} />}
                  {t('desk.fx.' + k)}
                </button>
              )
            })}
          </div>
          <label className="enc-custom">
            <LuPencilLine />
            <input
              className="enc-other"
              maxLength={32}
              placeholder={t('desk.fxCustom')}
              aria-label={t('desk.fxCustom')}
              value={custom}
              onChange={(e) => {
                rename(e.target.value)
                pick('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) apply()
              }}
            />
          </label>
          <div className="enc-duration">
            <label title={t('desk.fxTimer')}>
              <LuHourglass />
              {t('desk.fxRounds')}
              <input
                inputMode="numeric"
                maxLength={3}
                aria-description={t('desk.fxTimer')}
                value={rounds}
                placeholder="∞"
                onChange={(e) => {
                  if (/^\d*$/.test(e.target.value)) setRounds(e.target.value)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') apply()
                }}
              />
            </label>
            <SegmentControl
              label={t('desk.fxRounds')}
              value={rounds}
              onChange={setRounds}
              grid
              options={['', '1', '2', '10'].map((n) => ({
                key: n,
                label: n || t('desk.fxAlways'),
              }))}
            />
          </div>
          {tooLong && <span role="alert">{t('desk.fxLimit')}</span>}
          <div className="enc-apply">
            <LuNotebookPen />
            <InlineText
              label={entry.name + ' · ' + t('desk.fxNote')}
              value={entry.note}
              maxLength={500}
              placeholder={t('desk.fxNote')}
              onCommit={(note) => {
                noteDraft.current = note
                save({ note })
              }}
            />
            <button
              type="button"
              style={goldBtn}
              disabled={!key || tooLong || (!!rounds && !Number(rounds))}
              onClick={apply}
            >
              <LuCheck size={14} />
              {t(updating ? 'desk.fxEdit' : 'desk.fxApply')}
            </button>
          </div>
        </AnchoredPopover>
      )}
      {entry.note && <span className="enc-note">{entry.note}</span>}
    </div>
  )
}
