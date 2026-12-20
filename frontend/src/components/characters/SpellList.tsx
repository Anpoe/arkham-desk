import { gearSpells, setGearFocus } from './gearSpells'
import { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { content } from '../../api'
import ContentListField, { type ContentListFieldProps } from './ContentListField'
import type { ContentRefValue } from './ContentBrowser'
import { SheetFormulaContext } from './sheetFormulaContext'
import { SpellPathChange, spellOptions, sourceCounts } from './spellOptions'
import { countSpells, spellLimits } from './spellLimits'
import lists from './spellLists.json'
import './spellList.css'

type Entry = Record<string, unknown>
type Catalog = Record<string, { source?: string; data?: Entry; name?: string; missing?: boolean }>
const index: Record<string, Record<string, Record<string, string[]>>> = lists
const classes: Record<string, string> = {
  fighter: '战士',
  rogue: '游荡者',
  cleric: '牧师',
  druid: '德鲁伊',
  paladin: '圣武士',
  artificer: '奇械师',
  ranger: '游侠',
  wizard: '法师',
  sorcerer: '术士',
  bard: '吟游诗人',
  warlock: '魔契师',
}

function useClassSpells(schema: string, klass: string, maxLevel: number) {
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ key: string; entries: Catalog; failed?: boolean }>()
  const key = [schema, klass, maxLevel, retry].join('/')
  const levels = index[schema]?.[klass]
  useEffect(() => {
    if (!levels || !maxLevel) return
    let cancelled = false
    const ids = Object.entries(levels)
      .filter(([rank]) => Number(rank) <= maxLevel)
      .flatMap(([, ids]) => ids)
    async function load() {
      const entries: Catalog = {}
      for (let i = 0; i < ids.length; i += 60) {
        const page = await content.resolve(schema, ids.slice(i, i + 60))
        if (cancelled) return
        Object.assign(entries, page.entries)
      }
      setResult({ key, entries })
    }
    void load().catch(() => {
      if (!cancelled) setResult({ key, entries: {}, failed: true })
    })
    return () => {
      cancelled = true
    }
  }, [key, levels, maxLevel, schema])
  const current = result?.key === key ? result : undefined
  return {
    catalog: current?.entries || {},
    loading: levels && maxLevel > 0 && !current,
    failed: current?.failed,
    retry: () => setRetry((n) => n + 1),
  }
}

function useSpellRows(
  schema: string,
  sheet: Entry | null,
  source: Entry | undefined,
  saved: ContentRefValue[]
) {
  const entries: Entry = { ...source }
  const pick = sheet?.klass as ContentRefValue | undefined
  const profession = pick?._ref ? (entries[pick._ref] as Entry) : pick
  const name = String(profession?.name ?? '').trim()
  const klass = classes[name.toLowerCase()] ?? name
  const fullList = !!index[schema]?.[klass]
  const fallbackPrepares =
    fullList ||
    klass === '法师' ||
    (!!profession?.prepares && profession.prepares !== 'none') ||
    (!name && !pick?._ref)
  const level = Number(sheet?.level || 0)
  const sub = sheet?.subclass as ContentRefValue | undefined
  const subclass = String((sub?._ref ? (entries[sub._ref] as Entry) : sub)?.name || '')
  const modifier = Number(String(sheet?.spell_mod ?? 0).replace('−', '-')) || 0
  const limits = spellLimits(schema, klass, subclass, level, modifier)
  const prepares = limits?.daily ?? fallbackPrepares
  const half = ['圣武士', '奇械师', '游侠'].includes(klass)
  const locked = schema === 'dnd-5e-2014' && klass === '圣武士' && level < 2
  const slotRanks = Array.from({ length: 9 }, (_, i) => i + 1).filter(
    (n) => Number(sheet?.['slots_' + n + '_total']) > 0
  )
  const maxLevel =
    sheet && 'slots_1_total' in sheet && fullList
      ? Math.max(0, ...slotRanks)
      : locked
        ? 0
        : Math.min(half ? 5 : 9, Math.ceil(level / (half ? 4 : 2)))
  const { catalog, loading, failed, retry } = useClassSpells(schema, klass, maxLevel)

  const owned = new Set(saved.map((row) => row._ref || row._customOf))
  const available: ContentRefValue[] = []
  const spellOrder = new Map<string, number>()
  for (const [id, item] of Object.entries(catalog)) {
    if (item.missing || !item.data) continue
    spellOrder.set(id, spellOrder.size)
    entries[id] ??= { ...item.data, name: item.name ?? item.data.name }
    if (!owned.has(id)) available.push({ _ref: id, _source: item.source })
  }
  const grants = gearSpells(sheet ?? {}, entries)
  const rows: ContentRefValue[] = [...saved, ...grants, ...available]
  const rank = (row: ContentRefValue) => {
    const detail = row._ref ? (entries[row._ref] as Entry) : row
    const n = detail?.level
    return n == null || n === '' ? 10 : Number(n)
  }

  return {
    entries,
    rows,
    rank,
    limits,
    prepares,
    name,
    klass,
    available,
    spellOrder,
    loading,
    failed,
    retry,
  }
}
export function CombatFocus({
  schema,
  sheet,
  source,
  saved,
  change,
}: {
  schema: string
  sheet: Entry
  source: Entry
  saved: ContentRefValue[]
  change?: (key: string, value: unknown) => void
}) {
  const { t } = useTranslation()
  const { rows, entries, rank, loading, failed, retry } = useSpellRows(schema, sheet, source, saved)
  const choices = rows
    .flatMap((row, i) => {
      const detail = row._ref ? (entries[row._ref] as Entry) : row
      return detail?.concentration === true && detail.name
        ? [
            {
              i,
              name: String(detail.name) + (row.gearSource ? ' · ' + String(row.gearSource) : ''),
              rank: rank(row),
            },
          ]
        : []
    })
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
  const active = choices.find(({ i }) => rows[i]._per?.concentrating)
  function concentrate(index: number) {
    if (!change) return
    setGearFocus(sheet, change, rows[index])
    const next = saved.map((row, i) => {
      if (i !== index && !row._per?.concentrating) return row
      return { ...row, _per: { ...row._per, concentrating: i === index } }
    })
    if (index >= saved.length && !rows[index]?.gearSource)
      next.push({ ...rows[index], _per: { ...rows[index]._per, concentrating: true } })
    if (next.length !== saved.length || next.some((row, i) => row !== saved[i]))
      change('spells', next)
  }

  return (
    <>
      {' '}
      <label className="combat-focus" data-active={!!active}>
        {t('spellList.focus')}
        <select
          aria-busy={loading}
          value={active?.i ?? -1}
          disabled={!change || !choices.length}
          onChange={(e) => concentrate(Number(e.target.value))}
        >
          <option value={-1}>{t('spellList.noFocus')}</option>
          {choices.map(({ i, name }) => (
            <option key={i} value={i}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {failed && (
        <button type="button" onClick={retry}>
          重试加载专注法术
        </button>
      )}
    </>
  )
}
export default function SpellList(props: ContentListFieldProps) {
  const { t } = useTranslation()
  const sheet = useContext(SheetFormulaContext)
  const [filter, setFilter] = useState<number>()
  const schema = props.schemaId!
  const saved: ContentRefValue[] = Array.isArray(props.value) ? props.value : []
  const {
    entries,
    rows,
    rank,
    limits,
    prepares,
    name,
    klass,
    available,
    spellOrder,
    loading,
    failed,
    retry,
  } = useSpellRows(schema, sheet, props.entries, saved)
  const ranks = [...new Set([0, ...rows.map(rank)])]
    .filter((n) => n >= 0 && n <= 9)
    .sort((a, b) => a - b)
  const selected = filter !== undefined && ranks.includes(filter) ? filter : undefined
  const fields = { ...props.definition?.per_entry_fields }
  delete fields.ability
  if (!prepares) delete fields.prepared
  const counts = countSpells(
    saved,
    rank,
    (row) => String((row._ref ? (entries[row._ref] as Entry) : row)?.name || ''),
    [name, klass],
    limits?.trickster
  )
  const options = spellOptions(schema, sheet)
  const paths = (sheet?._spell_paths || {}) as Record<string, string>
  const setPaths = useContext(SpellPathChange)
  const picks = sourceCounts(options, saved, rank)
  function counter(label: string, used: number, cap?: number, hint = t('spellList.countHint')) {
    const delta = cap === undefined ? 0 : cap - used
    const status =
      delta === 0
        ? ''
        : t(delta < 0 ? 'spellList.over' : 'spellList.remaining', { count: Math.abs(delta) })
    return (
      <span
        className="spell-tally"
        data-over={delta < 0}
        title={hint}
        aria-description={hint}
        tabIndex={0}
      >
        {label}{' '}
        <b>
          {used}
          {cap === undefined ? '' : '/' + cap}
        </b>
        {status && <span>{status}</span>}
      </span>
    )
  }
  return (
    <div className="spell-list">
      <div className="spell-toolbar">
        <div className="spell-levels" role="group" aria-label={t('spellList.levels')}>
          {[undefined, ...ranks].map((n) => (
            <button
              key={n ?? 'all'}
              type="button"
              aria-pressed={selected === n}
              onClick={() => setFilter(n)}
            >
              {n == null
                ? t('spellList.all')
                : n === 0
                  ? t('spellList.cantrip')
                  : t('spellList.rank', { level: n })}
            </button>
          ))}
        </div>
        <div className="spell-count" aria-live="polite">
          {limits && (
            <>
              {(limits.cantrips > 0 || counts.cantrips > 0) &&
                counter(t('spellList.cantripCount'), counts.cantrips, limits.cantrips)}
              {limits.book &&
                counter(t('spellList.book'), counts.leveled, undefined, t('spellList.bookHint'))}
              {counter(
                t(limits.known ? 'spellList.known' : 'spellList.prepared'),
                limits.daily ? counts.prepared : counts.leveled,
                limits.spells
              )}
            </>
          )}
          {!limits &&
            fields.prepared &&
            counter(
              fields.prepared.label || t('spellList.prepared'),
              counts.prepared,
              Number(sheet?.max_prepared) || undefined
            )}
          {picks.groups.map(({ option, pick, selected }) => {
            const name = option.name === '高等精灵' ? t('spellList.highElf') : option.name
            const kind =
              pick.ranks.length !== 1
                ? t('spellList.flexible')
                : pick.ranks[0] === 0
                  ? t('spellList.cantripCount')
                  : t('spellList.rank', { level: pick.ranks[0] })
            const label =
              option.name === '高等精灵' ? t('spellList.elfCantrip') : name + ' · ' + kind
            const hint =
              option.name === '高等精灵'
                ? t('spellList.elfHint')
                : [pick.hint, t('spellList.pickHint', { source: name })].filter(Boolean).join(' · ')
            return (
              <span key={option.key + ':' + pick.ranks.join('-')}>
                {counter(label, selected, pick.count, hint)}
              </span>
            )
          })}
          {counts.extra > picks.used && counter(t('spellList.extra'), counts.extra - picks.used)}
        </div>
      </div>
      {options.some((o) => o.paths.length > 0) && (
        <div className="spell-paths">
          {options
            .filter((o) => o.paths.length > 0)
            .map((o) => (
              <label className="spell-focus" key={o.key}>
                {o.name}
                <select
                  value={paths[o.key] || ''}
                  disabled={props.readOnly || !setPaths}
                  onChange={(event) => setPaths?.({ ...paths, [o.key]: event.target.value })}
                >
                  <option value="">{t('spellList.choosePath')}</option>
                  {o.paths.map((path) => (
                    <option key={path} value={path}>
                      {path}
                    </option>
                  ))}
                </select>
              </label>
            ))}
        </div>
      )}
      {loading && <div role="status">{t('common.loading')}</div>}
      {failed && (
        <div role="alert">
          {t('spellList.failed')}{' '}
          <button type="button" onClick={retry}>
            {t('spellList.retry')}
          </button>
        </div>
      )}
      <ContentListField
        {...props}
        definition={{ ...props.definition, per_entry_fields: fields }}
        entries={entries}
        value={rows}
        filterLevel={selected}
        spellLevel={rank}
        spellOrder={spellOrder}
        spellSource={(row) =>
          String(
            row.gearSource ||
              row._per?.grantedBy ||
              (spellOrder.has(String(row._ref || row._customOf)) ? klass : '')
          )
        }
        virtualStart={saved.length}
        onChange={(next) => {
          // Unchanged catalog rows are view-only. Only a checked row gets its own saved copy.
          const virtual = new Set(available)
          const changed = next.filter((row) => !virtual.has(row) && !row.gearSource)
          if (changed.some((row) => !rows.includes(row) && rank(row) !== selected))
            setFilter(undefined)
          props.onChange?.(changed)
        }}
      />
    </div>
  )
}
