import ActorLinks from '../ActorLinks'
import { rollScore } from '../combatData'
import { LuDices } from 'react-icons/lu'
import CombatantVitals from './CombatantVitals'
import { useTranslation } from 'react-i18next'
import { LuArrowDownWideNarrow, LuChevronLeft, LuChevronRight, LuTrash2 } from 'react-icons/lu'
import CompactNumber from '../../characters/CompactNumber'
import { ghostBtn, goldBtn, iconBtn } from '../../characters/characterStyles'
import {
  nextTurn,
  previousTurn,
  removeCombatant,
  sortByScore,
  updateCombatant,
} from '../initiative'
import type { InitiativeState } from '../types'

interface OrderedInitiativeProps {
  extra?: React.ReactNode
  state: InitiativeState
  onChange: (state: InitiativeState) => void
}

/** One combatant after another, highest score first. */
export default function OrderedInitiative({ state, onChange, extra }: OrderedInitiativeProps) {
  const { t } = useTranslation()
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="enc-turn-tools" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => onChange(previousTurn(state))}
          style={{ ...goldBtn, padding: '5px 10px' }}
          disabled={!state.entries.length}
        >
          <LuChevronLeft size={14} aria-hidden="true" /> {t('desk.previousTurn')}
        </button>
        <button
          type="button"
          onClick={() => onChange(nextTurn(state))}
          style={{ ...goldBtn, padding: '5px 10px' }}
          disabled={!state.entries.length}
        >
          {t('gmScreen.initiative.next')} <LuChevronRight size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onChange(sortByScore(state))}
          style={{ ...ghostBtn, padding: '5px 10px' }}
          disabled={state.entries.length < 2}
        >
          <LuArrowDownWideNarrow size={14} aria-hidden="true" /> {t('gmScreen.initiative.sort')}
        </button>
        {extra}
      </div>
      <ol
        className="enc-list"
        style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}
      >
        {state.entries.map((entry, index) => {
          const current = index === state.turn
          return (
            <li
              key={entry.id}
              aria-current={current ? 'step' : undefined}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '12px',
                borderRadius: 6,
                background: current ? 'var(--bg-deep)' : undefined,
                borderLeft: `3px solid ${current ? 'var(--gold)' : 'transparent'}`,
              }}
            >
              <div className="enc-score">
                <label>
                  <span className="sr-only">{entry.name} · </span>
                  <span style={{ display: 'block', textAlign: 'center', marginBottom: 4 }}>
                    {t('desk.init')}
                  </span>
                  <CompactNumber
                    value={entry.score}
                    onChange={(score) => onChange(updateCombatant(state, entry.id, { score }))}
                    style={{ width: 44, padding: '2px 6px', fontSize: 13 }}
                  />
                </label>
                <button
                  type="button"
                  title={t('desk.roll')}
                  aria-label={t('desk.roll') + ' · ' + entry.name}
                  onClick={() =>
                    onChange(
                      updateCombatant(state, entry.id, { score: rollScore(entry.modifier ?? 0) })
                    )
                  }
                >
                  <LuDices size={16} />
                  {entry.modifier != null && (entry.modifier >= 0 ? '+' : '') + entry.modifier}
                </button>
              </div>
              <div className="enc-actor" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                <span style={{ flex: 1, fontWeight: current ? 700 : 400, minWidth: 0 }}>
                  {entry.name}
                </span>
                <ActorLinks actor={entry} />
                <CombatantVitals
                  entry={entry}
                  save={(patch) => onChange(updateCombatant(state, entry.id, patch))}
                />
              </div>
              <button
                type="button"
                onClick={() => onChange(removeCombatant(state, entry.id))}
                aria-label={t('gmScreen.initiative.remove', { name: entry.name })}
                style={{ ...iconBtn, alignSelf: 'flex-start' }}
              >
                <LuTrash2 size={14} aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
