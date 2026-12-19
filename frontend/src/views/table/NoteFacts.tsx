import { useState } from 'react'
import { LuPlus, LuX, LuLock } from 'react-icons/lu'
import type { Entry, Module } from './store'
import PrepDialog from './PrepDialog'
import { RecordText } from './records'
import { SourceButton } from './PrepReferences'

type Props = {
  m: Module
  entry: Entry
  update?: (patch: Partial<Entry>) => void
  inspect?: (e: Entry) => void
}
type Fact = NonNullable<Entry['facts']>[number]

export default function NoteFacts({ m, entry, update, inspect }: Props) {
  const [opened, set] = useState(false)
  const facts = entry.facts ?? []
  const shared = m.entries.flatMap((e) =>
    e.id === entry.id
      ? []
      : (e.facts ?? []).filter((f) => f.related?.includes(entry.id)).map((f) => ({ owner: e, f }))
  )
  const rows = [...facts.map((f) => ({ owner: entry, f })), ...shared]
  function patch(i: number, change: Partial<Fact>) {
    update?.({ facts: facts.map((f, j) => (i === j ? { ...f, ...change } : f)) })
  }
  if (!update && !rows.length) return null
  return (
    <div className="note-source" style={{ gridColumn: '1/-1', overflowWrap: 'anywhere' }}>
      {update ? (
        <button type="button" onClick={() => set(true)}>
          <LuLock />
          主持人事实 · {rows.length}
        </button>
      ) : (
        <div className="record-heading">
          <LuLock />
          主持人事实 · {rows.length}
        </div>
      )}
      {!update &&
        rows.map(({ owner, f }, i) => (
          <div key={i} className="record-fact">
            <strong>{f.label}</strong>
            <RecordText text={f.text} />
            {inspect && owner.id !== entry.id && (
              <button type="button" onClick={() => inspect(owner)}>
                来自 · {owner.name}
              </button>
            )}
            {inspect &&
              f.related?.map((id) => {
                const target = m.entries.find((e) => e.id === id)
                return (
                  target &&
                  id !== entry.id && (
                    <button key={id} type="button" onClick={() => inspect(target)}>
                      → {target.name}
                    </button>
                  )
                )
              })}
            {(f.page || f.quote) && (
              <SourceButton
                inspect={inspect}
                m={m}
                entry={{
                  ...owner,
                  page: f.page,
                  quote: f.quote,
                  pages: undefined,
                  sources: owner.sources
                    ?.filter((s) => s.page === f.page)
                    .map((s) => ({ ...s, quote: f.quote ?? s.quote })),
                }}
              />
            )}
          </div>
        ))}
      {opened && update && (
        <PrepDialog title={'主持人事实 · ' + entry.name} width={780} close={() => set(false)}>
          <div className="note-source">
            {facts.map((f, i) => (
              <section key={i} className="note-fields fade-in folio-fields">
                <div className="record-heading folio-wide">
                  <LuLock />
                  事实 {i + 1}
                </div>
                <label>
                  事实标签
                  <input
                    aria-label="事实标签"
                    value={f.label}
                    onChange={(e) => patch(i, { label: e.target.value })}
                  />
                </label>
                <label>
                  事实页码
                  <input
                    aria-label="事实页码"
                    type="number"
                    min={1}
                    value={f.page ?? ''}
                    onChange={(e) =>
                      patch(i, { page: Math.max(0, Math.floor(+e.target.value)) || undefined })
                    }
                  />
                </label>
                <label>
                  共享至条目
                  <select
                    aria-label="共享至条目"
                    value=""
                    onChange={(e) => {
                      if (e.target.value)
                        patch(i, { related: [...(f.related ?? []), e.target.value] })
                    }}
                  >
                    <option value="">选择条目</option>
                    {m.entries
                      .filter((e) => e.id !== entry.id && !f.related?.includes(e.id))
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.kind} · {e.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="folio-wide">
                  事实内容
                  <textarea
                    rows={2}
                    aria-label="事实内容"
                    value={f.text}
                    onChange={(e) => patch(i, { text: e.target.value })}
                  />
                </label>
                <label className="folio-wide">
                  事实引文
                  <textarea
                    rows={2}
                    aria-label="事实引文"
                    value={f.quote ?? ''}
                    onChange={(e) => patch(i, { quote: e.target.value || undefined })}
                  />
                </label>
                <div className="row folio-shared" style={{ gridColumn: '1/-1' }}>
                  {f.related?.map((id) => {
                    const name = m.entries.find((e) => e.id === id)?.name ?? '条目已移除'
                    return (
                      <button
                        type="button"
                        key={id}
                        aria-label={'取消共享至' + name}
                        onClick={() => patch(i, { related: f.related?.filter((x) => x !== id) })}
                      >
                        {name}
                        <LuX />
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => {
                      if (
                        (!f.text && !f.quote && !f.label) ||
                        confirm('删除此事实及它在其他条目中的共享内容？')
                      )
                        update({ facts: facts.filter((_, j) => j !== i) })
                    }}
                  >
                    删除事实
                  </button>
                </div>
              </section>
            ))}
            <button
              type="button"
              onClick={() => update({ facts: [...facts, { label: '', text: '' }] })}
            >
              <LuPlus />
              添加事实
            </button>
            {shared.map(({ owner, f }, i) => (
              <div key={i} style={{ overflowWrap: 'anywhere' }}>
                <strong>
                  {owner.name} · {f.label}
                </strong>
                <p>{f.text}</p>
              </div>
            ))}
          </div>
        </PrepDialog>
      )}
    </div>
  )
}
