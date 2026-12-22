import { useContext, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { LuPlus, LuCheck, LuBookOpen, LuPackage } from 'react-icons/lu'
import ContentBrowser, { type ContentRefValue } from './ContentBrowser'
import { GrantContext, gearGrants } from './grantContext'
import { spellOptions, sourceCounts, type SpellPick, type SpellOption } from './spellOptions'
import { matchesPick, pickLabel } from './spellEligibility'
import { entry } from './upgradeSteps'
import { ghostBtn } from './characterStyles'

import type { ContentTypeDefinition } from './ContentEntryDetail'

type Props =
  { sources: string[]; spellList?: never } | { spellList: ContentTypeDefinition; sources?: never }
export default function GrantFollowups({ sources, spellList }: Props) {
  const context = useContext(GrantContext)
  const { t } = useTranslation()
  const [browse, setBrowse] = useState<{ option: SpellOption; pick: SpellPick }>()
  if (!context) return null
  const { data, entries, schema, patch } = context
  const spells: ContentRefValue[] = Array.isArray(data.spells) ? data.spells : []
  const equipment: ContentRefValue[] = Array.isArray(data.equipment) ? data.equipment : []
  const options = spellList ? spellOptions(schema, data) : []
  const choices = (data._spell_paths || {}) as Record<string, string>
  const { groups } = sourceCounts(options, spells, (row) => Number(entry(row, entries).level))
  const gear = (sources || []).flatMap((key) => (gearGrants[key] ? [gearGrants[key]] : []))
  const remaining = groups.filter(({ selected, pick }) => selected < pick.count)
  const active =
    browse &&
    groups.find(
      (g) =>
        g.option.key === browse.option.key &&
        g.pick.ranks.join() === browse.pick.ranks.join() &&
        g.pick.hint === browse.pick.hint
    )
  if (!remaining.length && !gear.length && !active) return null
  return (
    <div className="grant-followups">
      {remaining.map(({ option, pick, selected, rows }) => {
        const pending = option.paths.length > 0 && !choices[option.key]
        return (
          <section key={option.key + pick.ranks.join()}>
            <div>
              <LuBookOpen />
              <strong>{option.name}</strong>
              <span>{pickLabel(pick)}</span>
            </div>
            <button
              type="button"
              disabled={pending}
              style={ghostBtn}
              onClick={() => setBrowse({ option, pick })}
            >
              <LuPlus />
              {selected} / {pick.count}
            </button>
            {rows.length > 0 && (
              <div className="grant-known">
                {rows
                  .map((row) => String(entry(row, entries).name || ''))
                  .filter(Boolean)
                  .join('、')}
              </div>
            )}
          </section>
        )
      })}
      {gear.map(({ title, items }) =>
        items.map((item) => {
          const owned = equipment.some(
            (row) => (item._ref && item._ref === row._ref) || entry(row, entries).name === item.name
          )
          return (
            <section key={title + item.name}>
              <div>
                <LuPackage />
                <strong>{title}</strong>
                <span>{item.name}</span>
              </div>
              <button
                disabled={owned}
                style={ghostBtn}
                onClick={() =>
                  patch({
                    equipment: [
                      ...equipment,
                      { ...(item._ref ? { _ref: item._ref } : item), _per: { qty: 1 } },
                    ],
                  })
                }
              >
                {owned ? <LuCheck /> : <LuPlus />}
                {t(owned ? 'characters.alreadyAdded' : 'characters.addEntry')}
              </button>
            </section>
          )
        })
      )}
      {active &&
        createPortal(
          <ContentBrowser
            schemaId={schema}
            contentType="spell"
            typeDefinition={spellList}
            chosen={spells}
            labelOverride={active.option.name + ' · ' + pickLabel(active.pick)}
            warningFor={(item) =>
              matchesPick(schema, active.pick, item.entry_id, { ...item.data, name: item.name })
                ? ''
                : t('upgrade.outside', { rule: pickLabel(active.pick) })
            }
            onClose={() => setBrowse(undefined)}
            onChoose={(ref) => {
              if (active.selected >= active.pick.count || spells.some((s) => s._ref === ref._ref))
                return
              patch({
                spells: [
                  ...spells,
                  {
                    ...ref,
                    _per: {
                      learnedFrom: active.option.name,
                      ...(active.option.name === '受祝福的勇士'
                        ? { ability: 'charisma' }
                        : /德鲁伊教战士|德鲁伊勇士/.test(active.option.name)
                          ? { ability: 'wisdom' }
                          : {}),
                      grantPick: active.option.key + ':' + active.pick.ranks.join(','),
                    },
                  },
                ],
              })
            }}
          />,
          document.body
        )}
    </div>
  )
}
