import { useTranslation } from 'react-i18next'
import { sortByScore, addCombatant } from '../initiative'
import { rollScore } from '../combatData'
import { ghostBtn } from '../../characters/characterStyles'
import { LuDices } from 'react-icons/lu'
import { initiativeConfig, initiativeState, type InitiativeState } from '../types'
import AddCombatantForm from './AddCombatantForm'
import OrderedInitiative from './OrderedInitiative'
import type { PanelBodyProps } from './panelProps'
import SidesInitiative from './SidesInitiative'

/** The turn order, by score or by sides taking turns, with the round count. */
export default function InitiativePanel({
  panel,
  onState,
  host = false,
}: PanelBodyProps & { host?: boolean }) {
  const { t } = useTranslation()
  const config = initiativeConfig(panel.config)
  const state = initiativeState(panel.state, config)
  const withManual = (form: React.ReactNode) =>
    host ? (
      <details className="enc-manual">
        <summary>{t('desk.manualActor')}</summary>
        {form}
      </details>
    ) : (
      form
    )
  const save = (next: InitiativeState) => onState({ ...next })

  const roll = state.entries.some((e) => e.score == null) && (
    <button
      type="button"
      style={{ ...ghostBtn, marginLeft: 'auto' }}
      onClick={() =>
        save(
          sortByScore({
            ...state,
            entries: state.entries.map((e) =>
              e.score != null ? e : { ...e, score: rollScore(e.modifier ?? 0) }
            ),
          })
        )
      }
    >
      <LuDices size={16} />
      {t('desk.rollMissing')}
    </button>
  )
  if (!host && (state.paused || state.finished))
    return (
      <div className="enc-line">
        <strong>
          {t(state.finished ? 'desk.finished' : 'desk.paused')} ·{' '}
          {t('gmScreen.initiative.round', { round: state.round })}
        </strong>
        <button
          type="button"
          style={ghostBtn}
          onClick={() => save({ ...state, finished: false, paused: false })}
        >
          {t(state.finished ? 'desk.reopenFight' : 'desk.resumeFight')}
        </button>
      </div>
    )
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div className="enc-line" style={{ fontWeight: 600 }}>
        {!host && t('gmScreen.initiative.round', { round: state.round })}
        {config.mode === 'ordered' && state.entries.length > 0 && (
          <>
            {!host && (
              <span style={{ color: 'var(--gold)' }}>
                {t('desk.turn', { name: state.entries[state.turn]?.name })}
              </span>
            )}
            {!host && roll}
          </>
        )}
      </div>
      {config.mode === 'sides' ? (
        <SidesInitiative state={state} sides={config.sides} onChange={save} />
      ) : (
        <OrderedInitiative extra={host ? roll : null} state={state} onChange={save} />
      )}
      {state.entries.length === 0 && (
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
          {t('gmScreen.initiative.empty')}
        </p>
      )}
      {withManual(
        <AddCombatantForm
          config={config}
          entries={state.entries}
          onAdd={(combatants) =>
            save(combatants.reduce((next, combatant) => addCombatant(next, combatant), state))
          }
        />
      )}
    </div>
  )
}
