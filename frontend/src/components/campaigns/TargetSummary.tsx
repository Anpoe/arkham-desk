import type { campaigns } from '../../api'
import { useTranslation } from 'react-i18next'
import './hostPlay.css'
import './targetSummary.css'
export type Choice = Awaited<ReturnType<typeof campaigns.list>>[number]

function code(c: Choice, list: Choice[]) {
  const id = String(c.id)
  let size = 8
  while (
    size < id.length &&
    list.some((x) => x.id !== c.id && String(x.id).startsWith(id.slice(0, size)))
  )
    size++
  return '#' + id.slice(0, size)
}
export function optionText(c: Choice, list: Choice[]) {
  const name =
    Array.from(c.name).length > 18
      ? Array.from(c.name).slice(0, 3).join('') + '…' + Array.from(c.name).slice(-4).join('')
      : c.name
  return [
    code(c, list),
    name,
    c.system_display_name || c.system_name,
    c.gm_title,
    c.created_at?.slice(0, 10),
  ]
    .filter(Boolean)
    .join(' · ')
}
export function TargetSummary({
  list,
  id,
  scope,
  busy,
  hideCheck = false,
}: {
  list: Choice[]
  id: string
  scope?: string
  hideCheck?: boolean
  busy: boolean
}) {
  const { t } = useTranslation()
  const c = list.find((x) => String(x.id) === id)
  if (!c) return null
  return (
    <div className="target-summary">
      <strong>
        {code(c, list)} · {c.name}
      </strong>
      <span>
        {[c.system_display_name || c.system_name, c.gm_title, c.created_at?.slice(0, 10)]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {scope && <span>{t('hosting.pickScope', { scope })}</span>}
      {!busy && !hideCheck && (
        <a
          target="_blank"
          rel="noopener noreferrer"
          href={'/campaigns/' + encodeURIComponent(id) + '/overview'}
        >
          {t('hosting.pickCheck')}
        </a>
      )}
    </div>
  )
}
