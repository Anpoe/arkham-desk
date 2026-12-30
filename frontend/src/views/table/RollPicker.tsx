import { requestId } from './tableDraft'
import api from '../../api/client'
import { Outcome, root } from './RollControls'
import { useState, useRef } from 'react'
import { LuCopy, LuDices } from 'react-icons/lu'
import { useLibrary, type Receipt, type Choice } from './RollControls'
import { examples, TableGlyph } from './TableArtwork'
export function Picker({
  campaign = '',
  choices = [],
  copy,
}: {
  campaign?: string
  choices?: Choice[]
  copy?: (sheet: Choice) => void
}) {
  const { data, status, refresh } = useLibrary(campaign)
  const [q, search] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const pending = useRef<{ item: Choice; request: string } | null>(null)
  const [last, set] = useState<Receipt>()
  const top = useRef<HTMLInputElement>(null)
  async function roll(item: Choice) {
    if (busy) return
    wait(true)
    fail('')
    try {
      const job = pending.current ?? { item, request: requestId() }
      pending.current = job
      const receipt = (await api.post(root + '/draw', {
        ...job.item,
        campaign,
        request: job.request,
      })) as Receipt
      pending.current = null
      set(receipt)
      top.current?.scrollIntoView?.({ block: 'nearest' })
      refresh()
    } catch (e) {
      if ((e as { status?: number }).status === 422) pending.current = null
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const [tab, pick] = useState('抽取')
  const options = [
    ...choices,
    ...[...(data?.tables ?? []), ...(data ? examples : [])].map((t) => ({
      ...t,
      source: (t.version ? '通用' : '示例') + ' · ' + t.category,
    })),
  ].filter((t) => (t.name + ' ' + t.source).toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="rt-stack">
      {!copy && (
        <div className="rt-tabs">
          {['抽取', '历史'].map((k) => (
            <button key={k} aria-pressed={tab === k} onClick={() => pick(k)}>
              {k}
            </button>
          ))}
        </div>
      )}
      {status}
      {tab === '抽取' ? (
        <div className="rt-stack fade-in">
          <input
            ref={top}
            type="search"
            aria-label="搜索随机表"
            placeholder="搜索表名、模组或分类"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {error && (
            <div role="alert">
              {error}{' '}
              {pending.current && (
                <button type="button" onClick={() => void roll(pending.current!.item)}>
                  重试原抽取
                </button>
              )}
            </div>
          )}
          {last && (
            <div>
              <small>
                {last.source} · {last.name}
              </small>
              <Outcome value={last} />
            </div>
          )}
          {data && !options.length && <span>{q ? '没有匹配的随机表' : '暂无随机表'}</span>}

          {['当前场景', '本战役', '通用', '示例'].map((group) => {
            const items = options.filter(
              (item) =>
                (['当前场景', '通用', '示例'].find((k) => item.source.startsWith(k + ' · ')) ??
                  '本战役') === group
            )
            return items.length ? (
              <section className="rt-group" key={group}>
                <h3>
                  {group}
                  <small>{items.length}</small>
                </h3>
                {items.map((item, i) => (
                  <button
                    type="button"
                    className="rt-line"
                    key={i}
                    aria-disabled={busy || !!pending.current}
                    onClick={() => {
                      if (busy || pending.current) return
                      if (copy) copy(item)
                      else void roll(item)
                    }}
                  >
                    <TableGlyph name={item.name} />
                    <span>
                      {item.name}
                      <small>{item.source.replace(/^(当前场景|通用|示例) · /, '')}</small>
                    </span>
                    <small>{item.text.match(/\|\s*(\d*d\d+)\s*\|/i)?.[1]?.toUpperCase()}</small>
                    {copy ? <LuCopy /> : <LuDices />}
                    {copy ? '复制' : '暗掷'}
                  </button>
                ))}
              </section>
            ) : null
          })}
        </div>
      ) : (
        <div className="rt-stack fade-in">
          {data && !data.history.length && <span>本战役还没有抽取记录</span>}
          {data?.history.map((r) => (
            <div key={r.request}>
              <small>
                {new Date(r.time).toLocaleString()} · {r.source} · {r.name}
              </small>
              <Outcome value={r} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
