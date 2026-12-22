import { useTranslation } from 'react-i18next'
import type { ContentRefValue } from './ContentBrowser'
import { gearSpells, setGearFocus } from './gearSpells'
import { canCast, spellProfile } from './spellPreparation'

type Entry = Record<string, unknown>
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
  const { requiresPreparation } = spellProfile(schema, sheet, source)
  const rows: ContentRefValue[] = [...saved, ...gearSpells(sheet, source)]
  const choices = rows
    .flatMap((row, i) => {
      if (requiresPreparation && !canCast(row, source)) return []
      const detail = row._ref ? (source[row._ref] as Entry) : row
      return detail?.concentration === true && detail.name
        ? [
            {
              i,
              name: String(detail.name) + (row.gearSource ? ' · ' + String(row.gearSource) : ''),
              rank: Number(detail.level ?? 10),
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
    if (next.some((row, i) => row !== saved[i])) change('spells', next)
  }

  return (
    <label className="combat-focus" data-active={!!active}>
      {t('spellList.focus')}
      <select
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
  )
}
