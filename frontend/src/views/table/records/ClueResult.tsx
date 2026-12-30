import { LuClock, LuSearch, LuUsers, LuPaperclip } from 'react-icons/lu'
import type { Entry, State } from '../store'
import { RecordText } from './RecordText'

export function ClueResult({ entry, state, onProp }: { entry: Entry; state: State; onProp?:(id:string)=>void }) {
  const prop = entry.propId && state.props?.find(p=>p.id===entry.propId)
  const records = state.discoveries?.[entry.name]
  const rows = Array.isArray(records)
    ? records.filter((d) => d.kind === entry.kind && (!d.entryId || d.entryId === entry.id))
    : []
  return (
    <section className="pt-card record-result">
      <div className="record-trigger">
        <span className="record-kind">{entry.kind}</span>
        <b>{entry.name}</b>
        {!!entry.page && <span className="record-page">第 {entry.page} 页</span>}
      </div>
      <RecordText text={entry.text} />
      {prop && onProp && <button className="pt-entity" onClick={()=>onProp(prop.id)}><LuPaperclip />{prop.name} · {prop.description}</button>}
      {!!rows.length && (
        <ul className="record-track">
          {rows.map((d, i) => {
            const holders = state.actors.filter((a) => d.holders.includes(a.id))
            return (
              <li key={i}>
                <div className="record-trigger">
                  <strong>第 {d.turn} 轮</strong>
                  {d.stage && <span className="record-kind">{d.stage}</span>}
                </div>
                <div className="record-meta">
                  {d.time && (
                    <span>
                      <LuClock aria-label="时间" />
                      {d.time}
                    </span>
                  )}
                  {d.method && (
                    <span>
                      <LuSearch aria-label="获取方式" />
                      {d.method}
                    </span>
                  )}
                  {!!holders.length && (
                    <span>
                      <LuUsers aria-label="知情人" />
                      {holders.map((a) => a.name).join('、')}
                    </span>
                  )}
                </div>
                {!!d.evidence.length && (
                  <div className="record-items">
                    <LuPaperclip />
                    依据
                    {d.evidence.map((v, j) => (
                      <span key={j}>{v}</span>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
