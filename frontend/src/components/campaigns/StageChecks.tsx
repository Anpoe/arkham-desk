import { useTranslation } from 'react-i18next'
import { LuDice5, LuEye } from 'react-icons/lu'
import { parseDisclosureRows } from '../../views/table/sceneReading'
export default function Checks({
  text,
  onRecord,
}: {
  text: string
  onRecord?: (name: string, i: number) => void
}) {
  const { t } = useTranslation()
  if (!text.trim()) return null
  return (
    <section className="stage-checks">
      <h3>
        <LuDice5 />
        {t('stage.checks')}
      </h3>
      {parseDisclosureRows(text).map((row, i) => (
        <details key={i} className="stage-fold">
          <summary>
            {row.kind === 'rule' ? (
              <>
                <span>{row.grade}</span>
                <b>{row.condition}</b>
              </>
            ) : (
              <b>{t('stage.hint', { n: i + 1 })}</b>
            )}
            <LuEye aria-hidden="true" />
          </summary>
          <p>{row.kind === 'rule' ? row.result : row.raw}</p>
          {onRecord && (
            <button
              className="stage-link"
              type="button"
              onClick={() =>
                onRecord(row.kind === 'rule' ? row.condition : t('stage.hint', { n: i + 1 }), i)
              }
            >
              {t('desk.checkResult')}
            </button>
          )}
        </details>
      ))}
    </section>
  )
}
