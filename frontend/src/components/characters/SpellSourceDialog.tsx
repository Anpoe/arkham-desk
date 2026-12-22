import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { matchesPick, pickLabel } from './spellEligibility'
import { entry } from './upgradeSteps'
import { spellOptions } from './spellOptions'
import CharacterDialog from './CharacterDialog'
import { ghostBtn, goldBtn } from './characterStyles'
import type { ContentRefValue } from './ContentBrowser'

type Props = {
  schema?: string
  automatic?: string
  row: ContentRefValue
  sheet: Record<string, unknown>
  entries: Record<string, unknown>
  close: () => void
  save: (source: string) => void
}

export default function SpellSourceDialog({
  row,
  sheet,
  entries,
  close,
  save,
  schema,
  automatic = '',
}: Props) {
  const { t } = useTranslation()
  const current = String(row._per?.learnedFrom || '')
  const names = new Set<string>()
  for (const source of spellOptions(schema || '', sheet))
    if (source.picks.length) names.add(source.name)
  for (const key of [
    'klass',
    'subclass',
    'race',
    'subrace',
    'species',
    'background',
    'features',
    'optional_features',
    'feats',
    'racial_traits',
    'species_traits',
    'magic_items',
  ]) {
    const value = sheet[key]
    for (const pick of (Array.isArray(value) ? value : [value]) as ContentRefValue[]) {
      const entry = pick?._ref ? (entries[pick._ref] as ContentRefValue) : pick
      if (typeof entry?.name === 'string' && entry.name.trim()) names.add(entry.name.trim())
    }
  }
  names.delete(automatic)
  for (const label of t('spellList.sourceOptions').split('|')) names.add(label)
  const choices = [...names]
  const [selected, setSelected] = useState(
    !current ? '' : choices.includes(current) ? current : '__custom'
  )
  const [custom, setCustom] = useState(current)
  const value = selected === '__custom' ? custom.trim() : selected
  const source = spellOptions(schema || '', sheet).find((o) => o.name === value)
  const warning =
    value !== current &&
    source?.picks.length &&
    !source.picks.some((p) => matchesPick(schema || '', p, row._ref || '', entry(row, entries)))
      ? t('upgrade.outside', { rule: source.picks.map(pickLabel).join(' / ') })
      : ''
  const style = { ...ghostBtn, width: '100%', minHeight: 40, boxSizing: 'border-box' as const }
  return createPortal(
    <CharacterDialog
      title={t('spellList.source')}
      maxWidth={380}
      onClose={close}
      footer={
        <>
          <button type="button" style={ghostBtn} onClick={close}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            style={goldBtn}
            disabled={selected === '__custom' && !value}
            onClick={() => {
              if (
                !warning ||
                window.confirm(
                  t('upgrade.exception', { name: entry(row, entries).name || value, warning })
                )
              )
                save(value)
            }}
          >
            {t('common.save')}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 10 }}>
        <select
          style={style}
          aria-label={t('spellList.source')}
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">{automatic || t('spellList.unset')}</option>
          {choices.map((label) => (
            <option key={label} value={label}>
              {label}
            </option>
          ))}
          <option value="__custom">{t('spellList.customSource')}</option>
        </select>
        {warning && <span className="grant-warning">{warning}</span>}
        {selected === '__custom' && (
          <input
            style={style}
            maxLength={100}
            aria-label={t('spellList.customSource')}
            placeholder={t('spellList.customSource')}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
        )}
      </div>
    </CharacterDialog>,
    document.body
  )
}
