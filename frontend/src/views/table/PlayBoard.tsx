import { LuArrowRight, LuFeather, LuNotebookPen } from 'react-icons/lu'
import NoteMap from './NoteMap'
import './notes.css'
import { Theory } from './records'
import { useState } from 'react'
import type { Entry, Turn, Investigation } from './store'

type Props = {
  entries: Entry[]
  turns: Turn[]
  busy: boolean
  data: Investigation
  commit: (data: Investigation, t?: Turn) => void
  jump: (i: number) => void
  onProp?: (id:string)=>void
}
export default function PlayBoard({ entries, turns, busy, data, commit, jump, onProp }: Props) {
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [theory, setTheory] = useState('')
  const [label, rename] = useState('')
  const edges = data.edges ?? []
  const selected = edges.find((edge) => edge.from === first && edge.to === second)
  function pair(from: string, to: string) {
    const edge = edges.find((x) => x.from === from && x.to === to)
    setFirst(from)
    setSecond(to)
    rename(edge?.label ?? '')
    if (edge) setTheory(edge.note)
    else if (selected) setTheory('')
  }
  const nodes = entries.map(({ id, kind, name, text }) => ({
    id,
    kind,
    name,
    text,
    position: data.positions?.[id],
    links: edges.filter((x) => x.from === id).map(({ to, label }) => ({ to, label })),
  }))
  const options = entries.map((e, i) => (
    <option key={i} value={e.id}>
      {e.kind} · {e.name}
    </option>
  ))
  const a = entries.find((e) => e.id === first)
  const b = entries.find((e) => e.id === second)
  return (
    <div className="pt-stack board-view">
      <div className="prep">
        <NoteMap
          entries={nodes}
          board={{ from: first, to: second, pair }}
          people={false}
          planning={false}
          change={(updated) => {
            if (!busy)
              commit({
                ...data,
                positions: Object.fromEntries(
                  updated.filter((e) => e.position).map((e) => [e.id, e.position!])
                ),
              })
          }}
          open={(e) =>
            pair(first && first !== e.id ? first : e.id, first && first !== e.id ? e.id : '')
          }
        />
      </div>
      <div className="board-select">
        <select
          aria-label="第一条线索"
          value={first}
          onChange={(e) => pair(e.target.value, second)}
        >
          <option value="">选择线索（可选）</option>
          {options}
        </select>
        <LuArrowRight />
        <select
          aria-label="第二条线索"
          value={second}
          onChange={(e) => pair(first, e.target.value)}
        >
          <option value="">关联对象（可选）</option>
          {options}
        </select>
      </div>
      {onProp && [a,b].map((entry,i)=>entry?.propId && (i===0||entry!==a) &&
        <button key={entry.id} onClick={()=>onProp(entry.propId!)}>查看来源 · {entry.name}</button>)}
      {a && b && a !== b && (
        <input
          className="fade-in"
          aria-label="关系名称"
          placeholder="关系名称"
          value={label}
          onChange={(e) => rename(e.target.value)}
        />
      )}
      <textarea
        aria-label="我的推测"
        placeholder="我的推测"
        value={theory}
        onChange={(e) => setTheory(e.target.value)}
      />
      <button
        className="board-save"
        disabled={busy || !theory.trim() || !!(a && a === b)}
        onClick={() => {
          const link = [a?.name, b?.name].filter(Boolean).join(' ↔ ')
          const next =
            a && b
              ? {
                  ...data,
                  edges: [
                    ...edges.filter((x) => x !== selected),
                    { from: a.id, to: b.id, label: label.trim() || '推测', note: theory.trim() },
                  ],
                }
              : data
          commit(next, {
            role: 'system',
            text: [link, theory.trim()].filter(Boolean).join('\n'),
            note: true,
            privateTo: 'player',
            speaker: '玩家推测',
          })
          setTheory('')
          pair('', '')
        }}
      >
        <LuFeather />
        {selected ? '更新连线并追加推测' : '保存私人推测'}
      </button>
      {selected && (
        <button
          disabled={busy}
          onClick={() => {
            commit({ ...data, edges: edges.filter((x) => x !== selected) })
            pair('', '')
          }}
        >
          移除连线，保留记录
        </button>
      )}
      {turns.some((t) => t.note && t.speaker === '玩家推测') && (
        <div className="record-heading">
          <LuNotebookPen />
          推测记录
        </div>
      )}
      {turns.map(
        (t, i) =>
          t.note &&
          t.speaker === '玩家推测' && (
            <button key={i} className="record-jump" onClick={() => jump(i)}>
              <Theory text={t.text} entries={entries} />
            </button>
          )
      )}
    </div>
  )
}
