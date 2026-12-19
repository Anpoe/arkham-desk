import { LuUserRound, LuBackpack } from 'react-icons/lu'
import type { Actor } from '../store'
import { StatStrip } from './StatStrip'

export function ActorResult({ actor, match }: { actor: Actor; match: (s: string) => boolean }) {
  const full = match(actor.name)
  const stats = Object.entries(actor.stats).filter(([k, v]) => full || match(k + ' ' + v))
  const items = actor.items.filter((item) => full || match(item))
  if (!full && !stats.length && !items.length) return null
  return (
    <section className="pt-card record-result">
      <div className="record-heading">
        <LuUserRound />
        {actor.name}
      </div>
      {!!stats.length && <StatStrip stats={stats} />}
      {!!items.length && (
        <div className="record-items">
          <LuBackpack aria-label="背包" />
          {items.map((item, i) => (
            <span key={i}>{item}</span>
          ))}
        </div>
      )}
    </section>
  )
}
