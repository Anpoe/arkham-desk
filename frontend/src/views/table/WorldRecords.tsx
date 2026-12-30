import { useState } from 'react'
import { LuChevronRight, LuPlus } from 'react-icons/lu'
import { kinds, views, empty, type Memory, type Snapshot, type Write, when } from './worldTypes'
import Editor from './WorldEditor'
import Choices from './WorldChoices'

export default function Records({ data, write }: { data: Snapshot; write: Write }) {
  const [filter, setFilter] = useState('全部'),
    [q, search] = useState(''),
    [selected, select] = useState(''),
    [tab, choose] = useState('当前事实')
  const [draft, edit] = useState<Memory>()
  const groups = new Map<string, Memory[]>()
  for (const p of data.people || []) groups.set('人物' + p.name, [])
  for (const r of data.rows) {
    const key = r.kind + r.subject
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(r)
  }
  const list = groups.get(selected) || []
  const name = selected.slice(2),
    person = data.people?.find((p) => p.name === name)
  const npc = selected.startsWith('人物') && data.manual
  const latest = (arr: Memory[]) => arr.filter((r) => r.active !== false)
  if (draft) return <Editor initial={draft} write={write} cancel={() => edit(undefined)} />
  const add = (kind: string, subject: string) =>
    data.manual && (
      <button
        onClick={() =>
          edit({
            ...empty,
            kind,
            subject,
            view:
              subject && npc
                ? ({ 经历: '经历', 关系: '关系', 认知与秘密: '已知' } as Record<string, string>)[
                    tab
                  ] || '事实'
                : '事实',
          })
        }
      >
        <LuPlus />
        新增记录
      </button>
    )
  if (!selected)
    return (
      <>
        <div className="pt-row">
          <input
            autoFocus
            type="search"
            aria-label="搜索世界记录"
            placeholder="搜索对象、属性或内容"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {add(filter === '全部' ? '人物' : filter, '')}
        </div>
        <Choices items={['全部', ...kinds]} value={filter} set={setFilter} />
        <div className="fade-in wd-list" key={filter}>
          {Array.from(groups)
            .filter(
              ([k, rs]) =>
                (filter === '全部' || k.startsWith(filter)) &&
                (k + rs.map((r) => r.slot + r.value).join(' '))
                  .toLowerCase()
                  .includes(q.toLowerCase())
            )
            .map(([k, rs]) => (
              <button
                className="wd-line"
                key={k}
                onClick={() => {
                  select(k)
                  choose(k.startsWith('人物') && data.manual ? '认知与秘密' : '当前事实')
                }}
              >
                <b>{k.slice(2)}</b>
                <span>
                  {latest(rs)
                    .slice(-2)
                    .map((r) => r.value)
                    .join(' · ') || '人物资料'}
                </span>
                <LuChevronRight />
              </button>
            ))}
          {!groups.size && <div role="status">暂无{data.manual ? '' : '公开'}记录</div>}
        </div>
      </>
    )
  const records = (
    tab === '变更历史'
      ? [...list]
      : latest(list).filter((r) =>
          tab === '当前事实'
            ? views.indexOf(r.view) < 2
            : tab === '认知与秘密'
              ? ['已知', '判断', '秘密', '谎言', '披露条件'].includes(r.view)
              : r.view === tab
        )
  ).reverse()
  return (
    <>
      <div className="pt-row">
        <button autoFocus onClick={() => select('')}>
          全部对象
        </button>
        <b>{name}</b>
        {add(selected.slice(0, 2), name)}
      </div>
      <Choices
        items={[...(npc ? ['人物资料', '认知与秘密', '经历', '关系'] : []), '当前事实', '变更历史']}
        value={tab}
        set={choose}
      />
      <div key={tab} className="fade-in wd-list">
        {tab === '人物资料' ? (
          <>
            {person?.text || '暂无原始资料'}
            {person?.goal && <p>目标 · {person.goal}</p>}
            {person?.disclosure && <p>披露条件 · {person.disclosure}</p>}
          </>
        ) : records.length ? (
          records.map((r, i) => (
            <div
              className={'wd-entry' + (tab === '变更历史' || tab === '经历' ? ' wd-past' : '')}
              key={i}
            >
              <div className="pt-row">
                <b>
                  {r.view} · {r.slot}
                </b>
                {data.manual && (
                  <button onClick={() => edit({ ...r, correction: '' })}>修正</button>
                )}
              </div>
              <div>{r.value}</div>
              <span>
                {when(data, r.at ?? 0)} · {r.sender && r.sender + ' → '}
                {r.basis}
                {r.correction && ' · ' + r.correction}
              </span>
            </div>
          ))
        ) : (
          '暂无记录'
        )}
      </div>
    </>
  )
}
