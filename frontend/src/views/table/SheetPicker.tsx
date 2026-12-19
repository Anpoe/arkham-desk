import Link from '../../components/ResourceLink'
import CharacterAI from '../../components/characters/CharacterAI'
import { useEffect, useState } from 'react'
import { LuBookOpen, LuUserPlus } from 'react-icons/lu'
import { characters, type Schema } from '../../api'
import type { System } from './store'
import { compatible } from './sheet'
import { ghostBtn } from '../../components/characters/characterStyles'

export default function SheetPicker({
  value,
  system,
  change,
  disabled = false,
  exclude = [],
}: {
  value: string
  system: System
  change: (id: string) => void
  disabled?: boolean
  exclude?: string[]
}) {
  const [cards, setCards] = useState<Schema<'CharacterSummary'>[]>()
  const [error, fail] = useState(false)
  const [retry, reload] = useState(0)
  useEffect(() => {
    let generation = 0
    function refresh() {
      const n = ++generation
      characters
        .list()
        .then(({ characters: list }) => {
          if (n !== generation) return
          setCards(list.filter((c) => compatible(system, c.schema_ref) && !c.schema_missing))
          fail(false)
        })
        .catch(() => {
          if (n === generation) fail(true)
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      generation++
      window.removeEventListener('focus', refresh)
    }
  }, [system, retry])
  const selected = cards?.find((c) => c.id === value)
  const available = cards?.filter((c) => !exclude.includes(c.id))
  return (
    <>
      {selected?.portrait_path && (
        <img
          style={{ borderRadius: '50%', objectFit: 'cover' }}
          width={36}
          height={36}
          alt=""
          src={characters.portraitUrl(selected.id, selected.portrait_version)}
        />
      )}
      {available?.length ? (
        <select
          aria-label="绑定角色卡"
          disabled={disabled}
          value={selected?.id ?? ''}
          onChange={(e) => change(e.target.value)}
        >
          <option value="" disabled>
            选择角色卡
          </option>
          {available.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      ) : (
        !error && <span className="lb-notice">{cards ? '暂无可选角色卡' : '读取中…'}</span>
      )}
      {selected && (
        <Link style={ghostBtn} to={'/characters/' + encodeURIComponent(selected.id)}>
          <LuBookOpen size={15} />
          查看原卡
        </Link>
      )}
      {!selected && (
        <Link style={ghostBtn} to="/characters">
          <LuUserPlus size={15} />
          去角色页创建
        </Link>
      )}
      <CharacterAI
        system={system}
        disabled={disabled}
        created={(id) => {
          reload((n) => n + 1)
          change(id)
        }}
      />
      {error && <button onClick={() => reload(retry + 1)}>读取失败，重试</button>}
    </>
  )
}
