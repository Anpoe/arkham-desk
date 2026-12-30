import { activeEffects, effectName } from '../gmScreen/effects'
import ActorLinks from '../gmScreen/ActorLinks'
import { characters } from '../../api'
import { compatible } from '../../views/table/sheet'
import type { Entry, Module } from '../../views/table/store'
import {
  uniqueFighterName,
  sheetStats,
  entryStats,
  enrich,
  rollScore,
  type Fighter,
} from '../gmScreen/combatData'
import { useState, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { LuPlus, LuUsers, LuScroll, LuArrowRight, LuListOrdered, LuCheck } from 'react-icons/lu'
import TableArt from '../../views/table/TableArt'
import type { GmScreen } from '../gmScreen/useGmScreen'
import { initiativeConfig, initiativeState } from '../gmScreen/types'
import InitiativePanel from '../gmScreen/panels/InitiativePanel'
import { addCombatant } from '../gmScreen/initiative'
import { cancelBtn, inputStyle } from './campaignEditorShared'
import type { Subject } from './fieldState'

export interface EncounterProps {
  selected: string
  select: (id: string) => void
  gm: GmScreen

  cid: string
  preferred?: Subject
  guests: import('./crew').Member[]
  roster: (Subject & { entry: Entry })[]
  module?: Module
  onResult?: (v: Subject, detail: string) => void
  disabled: boolean
}
export default function DeskEncounter({
  gm,
  selected: id,
  select,
  guests,
  preferred,
  roster,
  module,
  onResult,
  disabled,
}: EncounterProps) {
  const { t } = useTranslation()
  const [adding, setAdding] = useState(false)
  const pending = useRef(false)
  const all = gm.panels?.filter((p) => p.kind === 'initiative') ?? []
  const panel =
    all.find((p) => p.id === id) ??
    all.find((p) => p.state.paused) ??
    all.find((p) => !p.state.finished) ??
    all[0]
  const [cards, setCards] = useState<Record<string, ReturnType<typeof sheetStats> | null>>({})
  const cardIds = JSON.stringify([
    ...new Set(
      roster.flatMap((s) => (s.entry.useCard && s.entry.characterId ? [s.entry.characterId] : []))
    ),
  ])
  useEffect(() => {
    let valid = true
    for (const key of JSON.parse(cardIds) as string[]) {
      characters
        .get(key)
        .then((c) => {
          if (c.schema_missing || (module && !compatible(module.system, c.schema_ref)))
            throw Error()
          if (valid)
            setCards((prev) => ({ ...prev, [key]: sheetStats({ ...c.data, ...c.computed }) }))
        })
        .catch(() => {
          if (valid) setCards((prev) => ({ ...prev, [key]: null }))
        })
    }
    return () => {
      valid = false
    }
  }, [cardIds, module])
  const ready = !!gm.panels
  const preferredButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!preferred || !ready) return
    const token = requestAnimationFrame(() => {
      preferredButton.current?.focus({ preventScroll: true })
      preferredButton.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(token)
  }, [preferred, ready])
  const fighters: Fighter[] = roster.map(({ key, name, entry }) => ({
    ...(entry.useCard ? cards[entry.characterId ?? ''] : module ? entryStats(module, entry) : {}),
    name: name.slice(0, 120),
    origin: key,
  }))
  for (const g of guests)
    fighters.push({ origin: g.id, name: g.name, hp: g.hp, ac: g.ac ?? undefined })
  function join(base: typeof state, f: Fighter) {
    const name = uniqueFighterName(f.name, base.entries)
    return addCombatant(
      { ...base, paused: false, finished: false },
      {
        ...f,
        name,
        score: module?.system === 'dnd' && f.modifier != null ? rollScore(f.modifier) : null,
        side: f.origin?.startsWith('guest:') ? cfg.sides[0].key : cfg.sides.at(-1)!.key,
      }
    )
  }
  async function create(first?: Fighter) {
    if (pending.current) return
    pending.current = true
    setAdding(true)
    try {
      const added = await gm.addPanel('initiative', t('gmScreen.kinds.initiative'))
      if (added) {
        select(added.id)
        if (first)
          await gm.savePanel(added.id, {
            state: { ...join(initiativeState(added.state, initiativeConfig(added.config)), first) },
          })
      }
    } finally {
      pending.current = false
      setAdding(false)
    }
  }
  const cfg = initiativeConfig(panel?.config ?? {})
  const state = initiativeState(panel?.state ?? {}, cfg)
  state.entries = state.entries.map((e) => enrich(e, fighters))
  const active = cfg.mode === 'ordered' ? state.entries[state.turn] : undefined
  const next =
    active && state.entries.length > 1
      ? state.entries[(state.turn + 1) % state.entries.length]
      : undefined
  const turn =
    active?.name ??
    (cfg.mode === 'sides' ? cfg.sides.find((s) => s.key === state.side)?.label : null)
  return (
    <div className="desk-combat fade-in">
      <div className="enc-banner">
        <TableArt />
        <div className="enc-round">
          <span>{t('gmScreen.initiative.round', { round: state.round })}</span>
          <strong aria-live="polite">{turn || t('desk.ready')}</strong>
        </div>
        {next && (
          <div className="enc-next">
            <LuArrowRight />
            <div>
              <span>{t('desk.upNext')}</span>
              <b>{next.name}</b>
            </div>
          </div>
        )}
      </div>
      {gm.error && <div role="alert">{gm.error}</div>}
      <div className="enc-layout">
        {fighters.length > 0 && (
          <aside>
            <h3>
              <LuUsers />
              {t('desk.fighters')}
            </h3>
            {gm.panels && fighters.length > 0 && (
              <div className="enc-line" style={{ marginBottom: 14 }}>
                {fighters.map((f, i) => {
                  const e = roster[i]?.entry
                  const loading =
                    e?.useCard && !!e.characterId && cards[e.characterId] === undefined
                  const hint = [t('desk.join'), f.reference, f.modifier != null && t('desk.roll')]
                    .filter(Boolean)
                    .join(' · ')
                  const matching = state.entries.filter((x) => x.origin === f.origin)
                  const joined = matching.length
                  const display = joined === 1 ? matching[0] : f
                  return (
                    <div className="enc-candidate" key={f.origin}>
                      <button
                        type="button"

                        ref={preferred?.key === f.origin ? preferredButton : undefined}
                        data-priority={preferred?.key === f.origin || undefined}
                        className="stage-ref"
                        disabled={
                          loading ||
                          adding ||
                          disabled ||
                          state.paused ||
                          state.finished ||
                          state.entries.length >= 100
                        }
                        title={joined ? t('desk.instances') : hint}
                        data-joined={joined || undefined}
                        aria-label={hint + ' · ' + f.name}
                        onClick={() =>
                          panel
                            ? void gm.savePanel(panel.id, { state: { ...join(state, f) } })
                            : void create(f)
                        }
                      >
                        <div>
                          <b>{f.name}</b>
                          <small>
                            {loading
                              ? t('hosting.pickLoading')
                              : [
                                  display.hp != null ? 'HP ' + display.hp : '',
                                  display.ac != null ? 'AC ' + display.ac : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || t('desk.noStats')}
                          </small>
                        </div>
                        {joined ? (
                          <span>
                            <LuCheck />
                            {joined > 1 ? '×' + joined : t('desk.inBattle')}
                          </span>
                        ) : null}
                        <LuPlus />
                      </button>
                      <ActorLinks actor={f} compact />
                    </div>
                  )
                })}
              </div>
            )}
          </aside>
        )}
        <section>
          <h3>
            <LuListOrdered />
            {t('desk.lineup')} <small>{state.entries.length}</small>
          </h3>
          {gm.panels && (!panel || state.finished) && (
            <button
              type="button"
              disabled={adding || disabled}
              style={cancelBtn}
              onClick={() => void create()}
            >
              <LuPlus />
              {t('desk.addTurn')}
            </button>
          )}
          {!gm.panels && !gm.error && <span role="status">{t('hosting.pickLoading')}</span>}
          {panel && (
            <fieldset disabled={disabled}>
              {all.length > 1 && (
                <select
                  aria-label={t('desk.battle')}
                  style={inputStyle}
                  value={panel.id}
                  onChange={(e) => select(e.target.value)}
                >
                  {all.map((p, i) => (
                    <option key={p.id} value={p.id}>
                      {i + 1} · {p.title}
                    </option>
                  ))}
                </select>
              )}
              {state.entries.length > 0 && (
                <div className="enc-line">
                  {!state.finished && (
                    <button
                      type="button"
                      style={cancelBtn}
                      aria-pressed={!!state.paused}
                      onClick={() =>
                        void gm.savePanel(panel.id, {
                          state: { ...state, paused: !state.paused, finished: false },
                        })
                      }
                    >
                      {t(state.paused ? 'desk.resumeFight' : 'desk.pauseFight')}
                    </button>
                  )}
                  <button
                    type="button"
                    style={cancelBtn}
                    aria-pressed={!!state.finished}
                    onClick={() =>
                      void gm.savePanel(panel.id, {
                        state: { ...state, finished: !state.finished, paused: false },
                      })
                    }
                  >
                    {t(state.finished ? 'desk.reopenFight' : 'desk.finishFight')}
                  </button>
                  <strong role="status">
                    {state.paused ? t('desk.paused') : state.finished ? t('desk.finished') : ''}
                  </strong>
                </div>
              )}
              <fieldset
                disabled={state.paused || state.finished}
                style={{ border: 0, padding: 0, minWidth: 0, margin: 0 }}
              >
                <InitiativePanel
                  host
                  key={panel.id}
                  panel={{ ...panel, state: { ...state } }}
                  onState={(state) => void gm.savePanel(panel.id, { state })}
                />
              </fieldset>
              {onResult && state.entries.length > 0 && (
                <button
                  type="button"
                  style={cancelBtn}
                  onClick={() =>
                    onResult(
                      {
                        key: 'combat:' + panel.id,
                        name:
                          t('desk.battle') +
                          ' · ' +
                          t('gmScreen.initiative.round', { round: state.round }),
                        category: 'combat',
                      },
                      state.entries
                        .map((e) =>
                          [
                            e.name,
                            e.hp != null ? 'HP ' + e.hp : '',
                            e.temp_hp ? t('desk.tempHp') + ' ' + e.temp_hp : '',
                            activeEffects(e.conditions)
                              .map(
                                ([k, n, i]) =>
                                  effectName(k, t) +
                                  (n
                                    ? ' (' +
                                      t(n - i === 1 ? 'desk.fxOne' : 'desk.fxLeft', { n: n - i }) +
                                      ')'
                                    : '')
                              )
                              .join('、'),
                            e.note,
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        )
                        .join('\n')
                        .slice(0, 2501)
                    )
                  }
                >
                  <LuScroll /> {t('desk.outcome')}
                </button>
              )}
            </fieldset>
          )}
        </section>
      </div>
    </div>
  )
}
