import UpgradeDetails from './UpgradeDetails'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuCheck, LuPlus } from 'react-icons/lu'
import { content } from '../../api'
import { chosen, type FeatureChoice } from './upgradeSteps'

type Values = Record<string, unknown>
type Props = {
  group: FeatureChoice
  data: Values
  entries: Values
  types?: Record<string, unknown>
  schema: string
  readOnly?: boolean
  onChange?: (key: string, value: unknown) => void
}

export default function FeatureChoicePicker({
  group,
  data,
  entries,
  schema,
  types,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation()
  const picks = (data._feature_choices || {}) as Record<string, string | string[]>
  const selected = chosen(group, data)
  const multiple = group.amount != null
  const full = multiple && !group.flexible && selected.length >= (group.amount || 1)
  const taken = Object.entries(picks)
    .filter(([key]) => key !== group.key && key.startsWith(group.key.split(':')[0] + ':'))
    .flatMap(([, v]) => v)
  const restricted = group.title.includes('剑圣')
  const parent = entries[group.key.split(':')[0]] as Values | undefined
  const ids = Object.values(group.options).flat().join(',')
  const [resolved, setResolved] = useState<Values>({})
  const [error, setError] = useState('')
  useEffect(() => {
    if (!ids) return
    let cancelled = false
    content.resolve(schema, ids.split(',')).then(
      (response) => {
        if (!cancelled) setResolved(response.entries || {})
      },
      (reason) => {
        if (!cancelled) setError(String(reason))
      }
    )
    return () => {
      cancelled = true
    }
  }, [ids, schema])
  return (
    <>
      {parent?.description && !group.owner && !group.key.endsWith(':mastery') ? (
        <UpgradeDetails
          className="upgrade-rule"
          schema={schema}
          types={types}
          kind="feature"
          entries={[parent]}
        >
          {group.title} · {t('upgrade.details')}
        </UpgradeDetails>
      ) : null}
      {error && <div role="alert">{error}</div>}
      {multiple && (
        <span className="upgrade-pick-count" role="status">
          {t(group.flexible ? 'upgrade.planCount' : 'upgrade.picked', {
            current: selected.length,
            total: group.amount,
          })}
        </span>
      )}
      <div className="upgrade-options" role="group" aria-label={group.title}>
        {Object.entries(group.options).map(([name, refs]) => {
          const descriptions = refs
            .map((ref) => (resolved[ref] || entries[ref]) as Values)
            .filter((x) => x?.description && Number(x.level) <= Number(data.level))
          const checked = selected.includes(name)
          return (
            <div className="upgrade-option" key={name}>
              <button
                type="button"
                disabled={readOnly || (!checked && (full || (restricted && taken.includes(name))))}
                aria-pressed={checked}
                onClick={() => {
                  const next = multiple
                    ? checked
                      ? selected.filter((x) => x !== name)
                      : [...selected, name]
                    : name
                  onChange?.('_feature_choices', { ...picks, [group.key]: next })
                }}
              >
                {checked ? <LuCheck /> : <LuPlus />}
                {name === '无畏战甲' && refs.includes('5et-cn-01fd6291c4aafab9339721f2')
                  ? '无畏者'
                  : name.replace(/^滑膛枪 · /, '火铳 · ')}
              </button>
              {descriptions.length > 0 && (
                <UpgradeDetails schema={schema} types={types} kind="feature" entries={descriptions}>
                  {t('upgrade.details')}
                </UpgradeDetails>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}
