import { useState } from 'react'
import {
  LuCompass,
  LuNotebookPen,
  LuTarget,
  LuPin,
  LuSearch,
  LuChevronRight,
  LuUserRound,
  LuMapPin,
  LuPackage,
  LuFileText,
} from 'react-icons/lu'
import type { Entry, State } from './store'
import { ClueResult } from './records'

const icons = { 人物: LuUserRound, 地点: LuMapPin, 物品: LuPackage, 线索: LuSearch }
export default function ClueJournal({
  entries,
  state,
  pins,
  pin,
  board,
  search,
  onProp,
  busy,
}: {
  entries: Entry[]
  state: State
  pins: string[]
  pin: (pins: string[]) => void
  board: () => void
  search: (name: string) => void
  onProp?: (id:string)=>void
  busy: boolean
}) {
  const [expanded, set] = useState('')
  const [closed, fold] = useState<string[]>([])
  const groups = new Map<string, Entry[]>()
  for (const e of entries) {
    const group = pins.includes(e.id) ? '置顶' : e.kind
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(e)
  }
  return (
    <div className="pt-stack journal">
      <h3>
        <LuTarget />
        当前目标
      </h3>
      {state.goals.length ? (
        <ul>
          {state.goals.map((g, i) => (
            <li key={i}>{g}</li>
          ))}
        </ul>
      ) : (
        '尚无目标'
      )}
      <button onClick={board}>
        <LuCompass />
        线索关联与推测
      </button>
      <h3>
        <LuNotebookPen />
        已知信息
      </h3>
      {!entries.length && '尚无记录'}
      {[...groups]
        .sort(([a], [b]) => Number(b === '置顶') - Number(a === '置顶'))
        .map(([kind, items]) => {
          const Icon = kind === '置顶' ? LuPin : (icons[kind as keyof typeof icons] ?? LuFileText)
          const open = !closed.includes(kind)
          return (
            <div key={kind} className="journal-group">
              <button
                aria-expanded={open}
                onClick={() => fold(open ? [...closed, kind] : closed.filter((k) => k !== kind))}
              >
                <Icon />
                {kind}
                <span>{items.length}</span>
                <LuChevronRight />
              </button>
              <div className="journal-fold" aria-hidden={!open} inert={!open}>
                <div>
                  {items.map((e) => {
                    const show = expanded === e.id
                    const pinned = pins.includes(e.id)
                    return (
                      <div className="journal-item" key={e.id}>
                        <div>
                          <button aria-expanded={show} onClick={() => set(show ? '' : e.id)}>
                            {e.name}
                          </button>
                          <button
                            disabled={busy}
                            aria-label={'置顶' + e.name}
                            aria-pressed={pinned}
                            onClick={() => {
                              pin(pinned ? pins.filter((id) => id !== e.id) : [...pins, e.id])
                              fold(closed.filter((k) => k !== (pinned ? e.kind : '置顶')))
                            }}
                          >
                            <LuPin />
                          </button>
                        </div>
                        <div className="journal-fold" aria-hidden={!show} inert={!show}>
                          <div>
                            {show && <ClueResult entry={e} state={state} onProp={onProp} />}
                            <button onClick={() => search(e.name)}>
                              <LuSearch />
                              定位原文
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )
        })}
    </div>
  )
}
