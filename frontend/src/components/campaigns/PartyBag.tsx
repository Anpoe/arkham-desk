import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LuArrowRightLeft, LuBackpack, LuChevronRight, LuPackage } from 'react-icons/lu'
import CharacterDialog from '../characters/CharacterDialog'
import CharacterChoice from './CharacterChoice'
import { useCrew, label } from './crew'
import { cancelBtn } from './campaignEditorShared'
import type { Request } from './FieldDialog'
import type { Host } from './stageModel'
import { readChanges } from './fieldState'

export default function PartyBag({
  close,
  open,
  records,
  canAct,
}: {
  close: () => void
  open: (r: Request) => void
  records: Host['records']
  canAct: boolean
}) {
  const { members } = useCrew()
  const { t } = useTranslation()
  const next = useRef<Request | undefined>(undefined)
  const { cancelled } = readChanges(records)
  return createPortal(
    <CharacterDialog
      maxWidth={600}
      title={t('desk.bag')}
      onClose={() => (next.current ? open(next.current) : close())}
    >
      {(dismiss) => (
        <div className="desk-form crew-list">
          {members.map((m) => (
            <section key={m.id} className="crew-card">
              <div className="crew-top">
                <LuBackpack />
                <strong>{label(m, members)}</strong>
                {m.schema_ref === 'guest' ? (
                  <small>{t('desk.sheetless')}</small>
                ) : (
                  <Link to={'/characters/' + encodeURIComponent(m.id)}>
                    {t('desk.sheet')}
                    <LuChevronRight aria-hidden="true" />
                  </Link>
                )}
              </div>
              {m.schema_ref === 'guest' && (
                <>
                  <div className="crew-empty">
                    {[m.hp != null ? 'HP ' + m.hp : '', m.ac != null ? 'AC ' + m.ac : '', m.memo]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {canAct && (
                    <CharacterChoice title="" onlyAdd profile={m} value="" onChange={() => {}} />
                  )}
                </>
              )}
              {m.items.length ? (
                m.items.map((item) => (
                  <div className="crew-loot" key={item.lot}>
                    <LuPackage />
                    <div>
                      <strong>
                        {item.name} × {item.quantity}
                      </strong>
                      <details>
                        <summary>{t('desk.trace')}</summary>
                        {records
                          .filter((r) => r.change?.move?.lot === item.lot && !cancelled.has(r.id))
                          .map((r) => (
                            <p key={r.id}>
                              {r.change?.scene_name} · {r.change?.result}
                            </p>
                          ))}
                      </details>
                    </div>
                    {canAct && (
                      <button
                        style={cancelBtn}
                        type="button"
                        aria-label={t('desk.move') + ' · ' + m.name + ' · ' + item.name}
                        onClick={() => {
                          next.current = {
                            subject: { key: item.key, name: item.name, category: 'item' },
                            lot: item.lot,
                            holder: m.id,
                          }
                          dismiss()
                        }}
                      >
                        <LuArrowRightLeft />
                        {t('desk.move')}
                      </button>
                    )}
                  </div>
                ))
              ) : (
                <span className="crew-empty">{t('desk.noReceipts')}</span>
              )}
            </section>
          ))}
          {canAct && <CharacterChoice title="" value="" onlyAdd onChange={() => {}} />}
        </div>
      )}
    </CharacterDialog>,
    document.body
  )
}
