import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Fields } from './PreparationFields'
import { names, sameName, sourceNames, sourceId } from './PreparationNames'
import { cancelBtn, inputStyle, submitBtn } from './campaignEditorShared'

type Props = Pick<Fields, 'view' | 'draft' | 'edit' | 'save' | 'blocked' | 'frozen'> & {
  reuse: (id: string) => void
}
export default function PreparationPerson({
  view,
  draft,
  edit,
  save,
  blocked,
  frozen,
  reuse,
}: Props) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState('')
  const label = draft.personName?.trim() || ''
  const local = view.objects.filter((o) => o.kind === 'person' && sameName(o.label, label))
  const candidates = view.candidates.filter(
    (c) => c.kind === 'person' && !c.object_id && sameName(c.label, label)
  )
  const name = names(view.objects)
  const origin = sourceNames(view.candidates)
  const choices = [
    ...local.map((o) => ({
      id: 'existing:' + o.id,
      label: [
        t('prepare.reuse'),
        name(o.id),
        view.candidates.find((c) => c.object_id === o.id)?.module_title,
        o.attitude,
      ]
        .filter(Boolean)
        .join(' · '),
      apply: () => reuse(o.id),
    })),
    ...candidates.map((c) => ({
      id: 'source:' + sourceId(c),
      label: t('prepare.useSource') + ' · ' + origin(c),
      apply: () => save({ action: 'person', source: c.source, confirmed: true }),
    })),
    {
      id: 'new',
      label: t('prepare.distinct', { name: label }),
      apply: () => save({ action: 'person', label, confirmed: true }),
    },
  ]
  const resolve = choices.length > 1
  const match = choices.find((c) => c.id === selection)
  const clear = () => {
    edit({ personName: undefined })
    setSelection('')
  }
  return (
    <div className="hosting-fields">
      <label>
        {t('prepare.personName')}
        <input
          style={inputStyle}
          value={draft.personName || ''}
          disabled={frozen}
          onChange={(e) => {
            setSelection('')
            edit({ personName: e.target.value || undefined })
          }}
        />
      </label>
      {resolve && (
        <fieldset className="hosting-fields hosting-session">
          <legend>{t('prepare.same')}</legend>
          {choices.map((c) => (
            <label key={c.id} className="hosting-check">
              <input
                type="radio"
                name="prep-identity"
                disabled={frozen}
                checked={selection === c.id}
                onChange={() => setSelection(c.id)}
              />
              {c.label}
            </label>
          ))}
        </fieldset>
      )}
      <div className="hosting-actions">
        <button
          style={submitBtn}
          disabled={blocked || !label || (resolve && !match)}
          onClick={() => {
            if (resolve) {
              match?.apply()
              setSelection('')
            } else save({ action: 'person', label })
          }}
        >
          {t(match?.id.startsWith('existing:') ? 'prepare.reuse' : 'prepare.only')}
        </button>
        {draft.personName && (
          <button style={cancelBtn} disabled={frozen} onClick={clear}>
            {t('prepare.cancel')}
          </button>
        )}
      </div>
    </div>
  )
}
