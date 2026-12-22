import { useState } from 'react'
import { LuChevronDown } from 'react-icons/lu'
import StepBody from './UpgradeStepBody'
import { useTranslation } from 'react-i18next'
import { selectStyle } from './CharacterPlacement'
import FeatureChoicePicker from './FeatureChoicePicker'
import { chosen, featureGroups } from './upgradeSteps'

type Values = Record<string, unknown>
type Props = {
  entries: Values
  schema: string
  data: Values
  readOnly: boolean
  onChange: (key: string, value: unknown) => void
}
export default function ProfessionChoices({ entries, schema, data, readOnly, onChange }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState('')
  const groups = featureGroups(data)
  if (!groups.length) return null
  const picks = (data._feature_choices || {}) as Record<string, string>
  return (
    <div className="profession-card profession-choices">
      {groups.map((group) =>
        group.amount != null || group.title.includes('剑圣') ? (
          <section key={group.key} className="profession-training">
            <button
              type="button"
              className="upgrade-toggle"
              aria-expanded={open === group.key}
              onClick={() => setOpen(open === group.key ? '' : group.key)}
            >
              {group.title}
              <small>{chosen(group, data).join('、') || t('upgrade.unselected')}</small>
              <LuChevronDown />
            </button>
            <StepBody expanded={open === group.key}>
              <div className="upgrade-editor">
                <FeatureChoicePicker
                  group={group}
                  entries={entries}
                  data={data}
                  schema={schema}
                  readOnly={readOnly}
                  onChange={onChange}
                />
              </div>
            </StepBody>
          </section>
        ) : (
          <label key={group.key}>
            <span>
              {group.title} · {t('characters.featureLevel', { level: group.level })}
            </span>
            <select
              style={selectStyle}
              disabled={readOnly}
              value={picks[group.key] || ''}
              onChange={(e) =>
                onChange('_feature_choices', { ...picks, [group.key]: e.target.value })
              }
            >
              <option disabled value="">
                {t('upgrade.unselected')}
              </option>
              {Object.keys(group.options).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )
      )}
    </div>
  )
}
