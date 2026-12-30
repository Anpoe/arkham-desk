import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuChevronDown } from 'react-icons/lu'
import { cancelBtn } from './campaignEditorShared'
import { names, sourceNames, sourceId } from './PreparationNames'
import type { View } from './PreparationActions'

export default function PreparationReferences({ view }: { view: View }) {
  const { t } = useTranslation()
  const id = useId()
  const [open, toggle] = useState(false)
  const name = names(view.objects)
  const origin = sourceNames(view.candidates)
  if (!view.objects.length && !view.candidates.length) return null
  return (
    <div className={open ? 'prep-id open' : 'prep-id'}>
      <button
        style={cancelBtn}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => toggle(!open)}
      >
        {t('prepare.identify')}
        <LuChevronDown
          size={15}
          aria-hidden
          style={{ transform: open ? 'rotate(180deg)' : undefined }}
        />
      </button>
      <div id={id} className="prep-references" inert={!open}>
        <div>
          <dl>
            {view.objects.map((o) => {
              const c = view.candidates.find((x) => x.object_id === o.id)
              return (
                <div key={o.id}>
                  <dt>
                    {t('prepare.' + o.kind)} · {name(o.id)}
                  </dt>
                  <dd>{o.id}</dd>
                  {c && (
                    <>
                      <dt>
                        {t('prepare.from')} · {origin(c)}
                      </dt>
                      <dd>{sourceId(c)}</dd>
                    </>
                  )}
                </div>
              )
            })}
            {view.candidates
              .filter((c) => !c.object_id)
              .map((c) => (
                <div key={sourceId(c)}>
                  <dt>
                    {t('prepare.from')} · {origin(c)}
                  </dt>
                  <dd>{sourceId(c)}</dd>
                </div>
              ))}
          </dl>
        </div>
      </div>
    </div>
  )
}
