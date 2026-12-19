import { useState } from 'react'
import type { IconType } from 'react-icons'
import {
  LuBackpack,
  LuBrain,
  LuChartColumn,
  LuClover,
  LuDroplet,
  LuFootprints,
  LuHeart,
  LuPencil,
  LuSearch,
  LuShield,
  LuShieldPlus,
  LuUserRound,
} from 'react-icons/lu'
import { characters } from '../../api'
import { framedImageStyle } from '../../components/characters/portraitCrop'
import { skills, type Card } from './sheet'
import type { Actor } from './store'
import TeamSection from './TeamSection'
import TeamStatGroup from './TeamStatGroup'
import './team-card.css'

const skillNames = new Set(Object.values(skills))
const vitals = new Map<string, { icon: IconType; color: string; scale?: number }>([
  ['HP', { icon: LuHeart, color: 'red', scale: 18 }],
  ['SAN', { icon: LuBrain, color: 'green', scale: 99 }],
  ['MP', { icon: LuDroplet, color: 'blue', scale: 20 }],
  ['幸运', { icon: LuClover, color: 'gold', scale: 100 }],
  ['AC', { icon: LuShield, color: 'blue' }],
  ['速度', { icon: LuFootprints, color: 'gold' }],
  ['临时HP', { icon: LuShieldPlus, color: 'green' }],
])

type Props = {
  actor: Actor
  card?: Card
  busy: boolean
  onEdit: () => void
  onSearch: (item: string) => void
}

export default function TeamCard({ actor, card, busy, onEdit, onSearch }: Props) {
  const { name, stats, items } = actor
  const entries = Object.entries(stats)
  const main = entries.filter(([key]) => !actor.link || vitals.has(key))
  const details = actor.link ? entries.filter(([key]) => !vitals.has(key)) : []
  const abilities = details.filter(([key]) => !skillNames.has(key))
  const checks = details.filter(([key]) => skillNames.has(key)).sort((a, b) => b[1] - a[1])
  const portrait = card?.portrait_path && characters.portraitUrl(card.id, card.portrait_version)
  const [failedPortrait, setFailedPortrait] = useState<string>()
  return (
    <section className="pt-card team-card" aria-label={name}>
      <button className="team-name" disabled={busy} onClick={onEdit} title="更换角色卡">
        <span className="team-portrait">
          {portrait && portrait !== failedPortrait ? (
            <img
              src={portrait}
              alt=""
              style={framedImageStyle(card?.portrait_crop)}
              onError={() => setFailedPortrait(portrait)}
            />
          ) : (
            <LuUserRound size={19} />
          )}
        </span>
        <strong>{name}</strong>
        <LuPencil size={14} />
        <span className="sr-only">更换角色卡</span>
      </button>
      {!!main.length && (
        <dl className="team-vitals">
          {main.map(([key, value]) => {
            const vital = vitals.get(key)
            const Icon = vital?.icon
            const max = stats[key + '上限']
            const scale = max > 0 ? max : vital?.scale
            const hint = max > 0 ? `上限 ${max}` : scale ? `进度条以 ${scale} 为满格` : undefined
            return (
              <div key={key} style={{ color: `var(--${vital?.color ?? 'gold'})` }} title={hint}>
                <dt>
                  {Icon && <Icon size={14} />}
                  <span>{key}</span>
                  {scale && (
                    <span className="team-track" aria-hidden="true">
                      <i
                        style={{ width: Math.min(100, Math.max(0, (value / scale) * 100)) + '%' }}
                      />
                    </span>
                  )}
                </dt>
                <dd>
                  {value}
                  {hint && <span className="sr-only">，{hint}</span>}
                </dd>
              </div>
            )
          })}
        </dl>
      )}
      {actor.link && (
        <TeamSection icon={LuChartColumn} label="属性与技能" count={details.length}>
          <TeamStatGroup label="属性" entries={abilities} />
          <TeamStatGroup label="技能" entries={checks} />
          {!details.length && <p>暂无属性与技能</p>}
        </TeamSection>
      )}
      <TeamSection icon={LuBackpack} label="背包" count={items.length}>
        {items.length ? (
          <ul className="team-items">
            {items.map((item, i) => (
              <li key={i}>
                <button onClick={() => onSearch(item)} title={`查询「${item}」`}>
                  <span>{item}</span>
                  <LuSearch size={14} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>背包为空</p>
        )}
      </TeamSection>
    </section>
  )
}
