import UpgradeDetails from './UpgradeDetails'
import GrantFollowups from './GrantFollowups'
import { useState, useRef, useEffect, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import {
  LuChevronsUp,
  LuCheck,
  LuChevronDown,
  LuBookOpen,
  LuSparkles,
  LuCircleCheck,
} from 'react-icons/lu'
import CharacterSheet from './CharacterSheet'
import CharacterDialog from './CharacterDialog'
import { ghostBtn, goldBtn, iconBtn } from './characterStyles'
import { sheetContext } from './sheetPrompts'
import FeatureChoicePicker from './FeatureChoicePicker'
import {
  complete,
  entry,
  progression,
  upgradeSteps,
  featureGroups,
  rulesClass,
} from './upgradeSteps'
import { spellLimits } from './spellLimits'
import UpgradeOptions from './UpgradeOptions'
import StepBody from './UpgradeStepBody'
import './upgrade.css'

type Values = Record<string, unknown>
type Props = ComponentProps<typeof CharacterSheet> & {
  saved: Values
  storageKey: string
  busy: boolean
  blocked: boolean
}
type RecordState = {
  from: number
  to: number
  before: Values
  ids: string[]
  prior?: string[]
  completedBefore?: string[]
  done: string[]
}
const stats = [
  'hp_max',
  'hit_dice',
  'proficiency',
  'spell_mod',
  'spell_attack',
  'spell_save_dc',
  'pact_slots_total',
  'pact_slot_level',
  ...Array.from({ length: 9 }, (_, i) => 'slots_' + (i + 1) + '_total'),
]
function grants(data: Values, fields = ['features', 'spells']) {
  return fields.flatMap((key) =>
    Array.isArray(data[key])
      ? data[key].map((row) => String(row?._ref || row?._customOf || '')).filter(Boolean)
      : []
  )
}
export default function UpgradeGuide({ saved, storageKey, busy, blocked, ...props }: Props) {
  const { document: doc, data = {}, entries = {} } = props
  const { t } = useTranslation()
  const previous = useRef(saved)
  const [record, setRecord] = useState<RecordState | null>(() => {
    try {
      const item = JSON.parse(localStorage.getItem(storageKey) || 'null')
      return item?.to === Number(saved.level) &&
        Number.isInteger(item.from) &&
        item.from >= 1 &&
        item.from < item.to &&
        item.to <= 20 &&
        Array.isArray(item.done) &&
        Array.isArray(item.ids) &&
        item.before
        ? item
        : null
    } catch {
      return null
    }
  })
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState('')
  const finish = useRef(false)
  useEffect(() => {
    const prior = previous.current
    previous.current = saved
    const from = Number(prior.level ?? 1),
      to = Number(saved.level ?? 1)
    if (from === to) return
    if (to < from || !Number.isInteger(to) || to > 20 || !Number.isInteger(from) || from < 1) {
      setRecord(null)
      setOpen(false)
      return
    }
    const context = sheetContext(doc, prior, entries)
    setRecord((old) => ({
      from: old?.from ?? from,
      to,
      before: old?.before ?? Object.fromEntries(stats.map((k) => [k, context[k]])),
      ids: old?.ids ?? grants(prior),
      completedBefore:
        old?.completedBefore ??
        featureGroups(prior)
          .filter((g) => complete(g, prior))
          .map((g) => g.key),
      prior: old?.prior ?? grants(prior, ['feats', 'optional_features']),
      done: [],
    }))
    setActive('')
    finish.current = false
    setOpen(true)
  }, [saved, doc, entries])
  useEffect(() => {
    try {
      if (record) localStorage.setItem(storageKey, JSON.stringify(record))
      else localStorage.removeItem(storageKey)
    } catch {
      /* Private browsing can disable storage. */
    }
  }, [record, storageKey])
  if (!record || !doc || record.to !== Number(saved.level)) return null
  const schema = props.schemaId || doc.id || ''
  const types = doc.content_types
  const { from, to, before, done } = record
  const klass = entry(data.klass, entries),
    sub = entry(data.subclass, entries)
  const steps = upgradeSteps(klass, sub, from, to, doc.id === 'dnd-5e-2024')
  if (!klass.name) steps.unshift({ id: 'klass', level: to, fields: ['klass'] })
  const groups = featureGroups(saved)
  for (const group of groups) {
    if (group.level <= from && record.completedBefore?.includes(group.key) && complete(group, data))
      continue
    steps.push({ id: 'feature', level: group.level, group, fields: [], source: group.title })
  }
  const key = (s: (typeof steps)[number]) => s.id + s.level + (s.family || s.group?.key || '')
  const context = sheetContext(doc, data, entries)
  const limits = (level: number, values: Values) =>
    spellLimits(
      doc.id || '',
      rulesClass(klass),
      String(sub.name),
      level,
      Number(String(values.spell_mod ?? 0).replace('−', '-')) || 0
    )
  const start = limits(from, before),
    end = limits(to, context)
  const options = (saved._automatic_grants as Values)?.spell_options
  if (
    (end || (Array.isArray(options) && options.length)) &&
    !steps.some((s) => ['wizard', 'spells'].includes(s.id))
  )
    steps.push({ id: 'spells', fields: ['spells'], level: to })
  const managed = saved._automatic_grants as Values | undefined
  const added = grants(saved)
    .filter(
      (id) =>
        !managed || Object.values(managed).some((ids) => Array.isArray(ids) && ids.includes(id))
    )
    .filter((id) => !record.ids.includes(id))
    .map((id): Values => ({ ...(entries[id] as Values), _id: id }))
    .filter((x) => x?.name)
  const features = Array.isArray(data.features)
    ? data.features
        .map((row) => entry(row, entries))
        .filter((x) => Number(x.level) > from && Number(x.level) <= to)
    : []
  const rulesFor = (step: (typeof steps)[number]) =>
    features.filter((x) => Number(x.level) === step.level && step.source?.includes(String(x.name)))
  const visibleSteps = steps.filter(
    (step) =>
      step.id !== 'options' ||
      step.family ||
      (rulesFor(step).length &&
        !groups.some((g) => g.level === step.level && step.source?.includes(g.title)))
  )
  const isDone = (s: (typeof steps)[number]) =>
    done.includes(key(s)) && (!s.group || complete(s.group, data))
  const count = visibleSteps.filter(isDone).length
  const alternatives = new Set(groups.flatMap((group) => Object.keys(group.options)))
  const spellIds = new Set(grants(saved, ['spells']))
  const grouped = Array.from({ length: to - from }, (_, i) => from + i + 1).map((level) => {
    const items = added.filter((x) => !spellIds.has(String(x._id)) && Number(x.level) === level)
    const names = [progression(klass, level), progression(sub, level)]
      .flatMap((x) => x.split('、'))
      .filter((name) => name && !alternatives.has(name) && !items.some((x) => x.name === name))
    return { level, items, names }
  })
  const extra = added.filter((item) => !grouped.some((group) => group.items.includes(item)))
  const newFeatures = grants(saved, ['features']).filter(
    (id) => !record.ids.includes(id) && !groups.some((g) => g.key === id)
  )
  const label = t('upgrade.title', { from, to })
  return (
    <>
      <button
        className="upgrade-launch"
        style={iconBtn}
        title={label + ' · ' + count + '/' + visibleSteps.length}
        aria-label={label + ' · ' + count + '/' + visibleSteps.length}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <LuChevronsUp size={20} />
      </button>
      {open && !blocked ? (
        <CharacterDialog
          title={label}
          maxWidth={680}
          onClose={() => {
            setOpen(false)
            if (finish.current) setRecord(null)
            finish.current = false
          }}
        >
          {(close) => (
            <div className="upgrade-guide">
              <div className="upgrade-head">
                <strong>
                  {String(klass.name || t('upgrade.klass'))} {String(sub.name || '')}
                </strong>
                <span aria-live="polite">
                  {count} / {visibleSteps.length}
                </span>
              </div>
              <meter aria-label={label} min={0} max={visibleSteps.length} value={count} />
              <div className="upgrade-stats">
                {start &&
                  end &&
                  (['cantrips', 'spells'] as const).map((k) =>
                    start[k] !== end[k] ? (
                      <div key={k}>
                        {t('upgrade.' + (k === 'cantrips' ? k : end.known ? 'known' : 'prepared'))}
                        <strong>
                          {start[k]} → {end[k]}
                        </strong>
                      </div>
                    ) : null
                  )}
                {stats.map((k) =>
                  before[k] != null && context[k] != null && before[k] !== context[k] ? (
                    <div key={k}>
                      {doc.fields?.[k]?.label ||
                        (doc.computed?.[k] as { label?: string })?.label ||
                        k}
                      <strong>
                        {String(before[k])} → {String(context[k])}
                      </strong>
                    </div>
                  ) : null
                )}
              </div>
              {added.length > 0 && (
                <section className="upgrade-added">
                  <header>
                    <LuCircleCheck />
                    {t('upgrade.added')}
                    <span>{added.length}</span>
                  </header>
                  {[...grouped.flatMap((g) => g.items), ...extra].map((x) => {
                    const spell = spellIds.has(String(x._id))
                    return (
                      <UpgradeDetails
                        key={String(x._id)}
                        schema={schema}
                        types={types}
                        kind={spell ? 'spell' : 'feature'}
                        entries={[x]}
                      >
                        {spell ? <LuSparkles /> : <LuBookOpen />}
                        <strong>{String(x.name)}</strong>
                        <span>
                          {spell
                            ? t('upgrade.spell')
                            : x.level
                              ? t('characters.featureLevel', { level: x.level })
                              : ''}
                        </span>
                        <LuChevronDown />
                      </UpgradeDetails>
                    )
                  })}
                </section>
              )}
              <GrantFollowups sources={newFeatures} />
              {grouped.map(({ level, names }) =>
                names.length ? (
                  <div className="upgrade-line" key={level}>
                    <b>{level}</b>
                    {names.join('、')}
                  </div>
                ) : null
              )}
              {visibleSteps.map((step) => {
                const id = key(step),
                  expanded = active === id,
                  checked = isDone(step)
                const confirm = (ready: boolean) => (
                  <button
                    style={checked ? ghostBtn : goldBtn}
                    disabled={
                      busy ||
                      (!checked && !ready) ||
                      (!checked &&
                        ((step.id === 'klass' && !klass.name) ||
                          (step.id === 'subclass' && !sub.name)))
                    }
                    onClick={(event) => {
                      event.currentTarget.closest('section')?.querySelector('button')?.focus()
                      setRecord({
                        ...record,
                        done: checked ? done.filter((x) => x !== id) : [...done, id],
                      })
                      setActive('')
                    }}
                  >
                    {t(checked ? 'upgrade.undo' : 'upgrade.checked')}
                  </button>
                )
                return (
                  <section className="upgrade-step" key={id}>
                    <button
                      className="upgrade-toggle"
                      aria-expanded={expanded}
                      onClick={(event) => {
                        setActive(expanded ? '' : id)
                        if (!expanded)
                          event.currentTarget.scrollIntoView?.({
                            block: 'start',
                            behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)')
                              .matches
                              ? 'instant'
                              : 'smooth',
                          })
                      }}
                    >
                      <span>{checked ? <LuCheck /> : step.level}</span>
                      {step.source
                        ? t(step.family || step.group ? 'upgrade.select' : 'upgrade.choice', {
                            name: step.source,
                          })
                        : t('upgrade.' + step.id)}
                      <LuChevronDown />
                    </button>
                    <StepBody expanded={expanded}>
                      <div
                        className={
                          step.id === 'health' ? 'upgrade-editor upgrade-health' : 'upgrade-editor'
                        }
                      >
                        {step.group && (
                          <FeatureChoicePicker
                            group={step.group}
                            data={data}
                            schema={schema}
                            types={types}
                            entries={entries}
                            readOnly={checked}
                            onChange={props.onChange}
                          />
                        )}
                        {step.id === 'options' &&
                          !step.family &&
                          rulesFor(step).map((x, i) => (
                            <UpgradeDetails
                              key={i}
                              className="upgrade-rule"
                              schema={schema}
                              types={types}
                              kind="feature"
                              entries={[x]}
                            >
                              {String(x.name)}
                            </UpgradeDetails>
                          ))}
                        {step.fields.some((name) => doc.fields?.[name]) && (
                          <CharacterSheet
                            {...props}
                            showUnplacedComputed={false}
                            document={{
                              ...doc,
                              mobile_layout_ast: undefined,
                              styles_css: '',
                              layout_ast: step.fields
                                .filter((name) => doc.fields?.[name])
                                .map((name) => ({ tag: 'g-field', attrs: { name } })),
                            }}
                          />
                        )}
                        {step.family ? (
                          <UpgradeOptions
                            key={step.family}
                            confirmed={checked}
                            family={step.family}
                            amount={step.amount || 1}
                            schema={schema}
                            types={types}
                            data={data}
                            prior={record.prior || []}
                            onChange={props.onChange}
                          >
                            {confirm}
                          </UpgradeOptions>
                        ) : step.group ? (
                          <>
                            <GrantFollowups sources={[step.group.key]} />
                            {confirm(complete(step.group, data))}
                          </>
                        ) : (
                          confirm(true)
                        )}
                      </div>
                    </StepBody>
                  </section>
                )
              })}
              <div className="upgrade-actions">
                <button style={ghostBtn} onClick={close}>
                  {t('upgrade.later')}
                </button>
                <button
                  style={goldBtn}
                  disabled={busy || count !== visibleSteps.length}
                  onClick={() => {
                    finish.current = true
                    close()
                  }}
                >
                  {t('upgrade.finish')}
                </button>
              </div>
            </div>
          )}
        </CharacterDialog>
      ) : null}
    </>
  )
}
