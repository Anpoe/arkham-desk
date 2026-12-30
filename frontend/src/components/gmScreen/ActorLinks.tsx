import { createContext, useContext } from 'react'
import { LuBookOpen, LuContact } from 'react-icons/lu'
import { useTranslation } from 'react-i18next'
import type { Entry } from '../../views/table/store'
export const ActorContext = createContext<{
  lookup: (key?: string) => Entry | undefined
  inspect: (entry: Entry) => void
  sheet: (id: string) => void
} | null>(null)
export default function ActorLinks({
  actor,
  compact,
}: {
  actor: { name: string; origin?: string; character_id?: string | null }
  compact?: boolean
}) {
  const ctx = useContext(ActorContext)
  const { t } = useTranslation()
  if (!ctx) return null
  const e = ctx.lookup(actor.origin)
  const card = actor.character_id || (e?.useCard && e.characterId)
  if (!card && !e) return null
  return (
    <span className="enc-links">
      {e && (
        <button
          type="button"
          title={t('desk.inspectActor')}
          aria-label={t('desk.inspectActor') + ' · ' + actor.name}
          onClick={() => ctx.inspect(e)}
        >
          <LuBookOpen />
          {!compact && t('desk.inspectActor')}
        </button>
      )}
      {card && (
        <button
          type="button"
          title={t('desk.viewCard')}
          aria-label={t('desk.viewCard') + ' · ' + actor.name}
          onClick={() => ctx.sheet(card)}
        >
          <LuContact />
          {!compact && t('desk.viewCard')}
        </button>
      )}
    </span>
  )
}
