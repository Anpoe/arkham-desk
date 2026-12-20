import { Disclosure, RecordMeta, RecordText } from './records'
import { combine } from './combine'
import { changedValues } from './finalize'
import { useState } from 'react'
import { LuSparkles } from 'react-icons/lu'
import Floating from '../../components/Floating'
import { goldBtn } from '../../components/characters/characterStyles'
import PrepDialog from './PrepDialog'
import { bindSettings, reviewModule, type Entry, type Module, type Settings } from './store'

const labels = {
  kind: '类型',
  name: '名称',
  text: '内容',
  numbers: '数值',
  templateName: '共用模板',
  identity: '身份',
  appearance: '外貌',
  goal: '动机',
  disclosure: '披露条件',
  when: '时间',
  order: '顺序',
}
export function previewReview(
  entries: Entry[],
  changes: Awaited<ReturnType<typeof reviewModule>>['changes']
) {
  const next = new Map(entries.map((e) => [e.id, e]))
  const names = new Map(entries.map((e) => [e.id, e.name]))
  for (const c of changes) if (c.name) names.set(c.id, c.name)
  const summary = []
  for (const c of changes) {
    const old = next.get(c.id)
    const item = { ...old, ...c } as Entry
    if (old?.characterId && !['人物', '怪物'].includes(item.kind)) item.kind = old.kind
    const lines: { label: string; before?: string; value: string }[] = []
    for (const k of Object.keys(labels) as (keyof typeof labels)[]) {
      if (!old && (k === 'kind' || k === 'name')) continue
      if (item[k] !== old?.[k]) {
        lines.push({ label: labels[k], before: old?.[k]?.toString(), value: String(item[k] ?? '') })
      }
    }
    if (c.tags) {
      const extra = [...new Set(c.tags)].filter((t) => !old?.tags?.includes(t))
      item.tags = [...(old?.tags ?? []), ...extra]
      for (const value of extra) lines.push({ label: '新增标签', value })
    }
    for (const field of ['links', 'branches'] as const) {
      const edges = [...(old?.[field] ?? [])]
      for (const edge of c[field] ?? []) {
        if (edges.some((l) => l.to === edge.to && l.label === edge.label)) continue
        edges.push(edge)
        lines.push({
          label: (field === 'links' ? '关联' : '分支') + ' · ' + edge.label,
          value: names.get(edge.to) ?? edge.to,
        })
      }
      if (edges.length) item[field] = edges
    }
    if (!lines.length) continue
    next.set(item.id, item)
    summary.push({ item, old, lines })
  }
  return { summary, entries: [...next.values()] }
}

export default function ReviewDialog({
  m,
  settings,
  apply,
  close,
  initial,
  locked,
}: {
  initial?: string
  locked?: boolean
  m: Module
  settings: Settings
  apply: (entries: Entry[], assets: Module['assets']) => void
  close: () => void
}) {
  const [scope, range] = useState(initial ? 'pick' : 'all')
  const [ids, pick] = useState(initial ? [initial] : ([] as string[]))
  const selected = m.entries.filter(
    (e) => scope === 'all' || (scope === 'pick' ? ids.includes(e.id) : scope === e.kind)
  )
  const [tasks, choose] = useState<string[]>([])
  const [moves, move] = useState(new Map<string, string>())
  const [proposals, propose] = useState<[string, string][]>([])
  const [skip, exclude] = useState<string[]>([])
  const flip = (a: string[], k: string) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k])
  function accept() {
    if (!preview) return
    const next = preview.entries.flatMap((e) => {
      const old = m.entries.find((x) => x.id === e.id)
      if (skip.includes(e.id)) return old ? [old] : []
      if (!old) return [e]
      const row = { ...e }
      for (const k of Object.keys(e) as (keyof Entry)[])
        if (skip.includes(e.id + '/' + k)) Object.assign(row, { [k]: old[k] })
      return [row]
    })
    const valid = new Set(next.map((e) => e.id))
    for (const e of next)
      for (const edge of [...(e.links ?? []), ...(e.branches ?? [])])
        if (!valid.has(edge.to) && skip.includes(edge.to)) {
          fail('请同时选中关联目标，或取消引用该目标的修改')
          return
        }
    if (moves.size && !confirm('将合并选中条目并转移关联，重复条目将从模组移除。继续？')) return
    try {
      const out = moves.size ? combine(m, next, moves) : { entries: next, assets: m.assets }
      apply(out.entries, out.assets)
    } catch (err) {
      fail(String(err))
    }
  }
  const [instruction, write] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [preview, show] = useState<ReturnType<typeof previewReview>>()
  const source = [m.source, ...(m.documents ?? []).map((d) => d.title + '\n' + d.text)]
    .filter(Boolean)
    .join('\n\n')
  const [include, toggle] = useState(!!source && source.length <= 80000)
  async function submit() {
    setBusy(true)
    fail('')
    try {
      const { changes, warnings } = await reviewModule(
        bindSettings({ ...m, entries: selected }, settings),
        [tasks.length ? '只执行：' + tasks.join('、') : '', instruction.trim()]
          .filter(Boolean)
          .join('\n'),
        include ? source : ''
      )
      const allowed = changes.filter(
        (c) =>
          selected.some((e) => e.id === c.id) ||
          (!m.entries.some((e) => e.id === c.id) && scope === 'all')
      )
      exclude([])
      move(new Map())
      propose(
        tasks.includes('重复条目检查')
          ? allowed.flatMap((c) =>
              c.mergeInto && selected.some((e) => e.id === c.mergeInto)
                ? [[c.id, c.mergeInto] as [string, string]]
                : []
            )
          : []
      )
      show(
        previewReview(
          m.entries,
          allowed.map((c) => {
            const patch = { ...c }
            delete patch.mergeInto
            return patch
          })
        )
      )
      if (warnings?.length) fail(warnings.join('；'))
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <PrepDialog title="AI 二次整理" width={720} close={close}>
      <div className="note-source">
        {!preview ? (
          <>
            <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
              <label>
                整理范围
                <select value={scope} onChange={(ev) => range(ev.target.value)}>
                  <option value="all">全部条目</option>
                  <option value="pick">指定条目</option>
                  {[...new Set(m.entries.map((e) => e.kind))].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              {scope === 'pick' && (
                <div className="fade-in" style={{ maxHeight: 150, overflow: 'auto' }}>
                  {m.entries.map((e) => (
                    <label key={e.id} style={{ display: 'block' }}>
                      <input
                        type="checkbox"
                        checked={ids.includes(e.id)}
                        onChange={() => pick(flip(ids, e.id))}
                      />
                      {e.name} · {e.kind}
                    </label>
                  ))}
                </div>
              )}
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {[
                  '语义去重',
                  '分类校正',
                  '固定小节归类',
                  '自建小节',
                  '数值提取',
                  '模板匹配',
                  '关联整理',
                  '原文查漏',
                  '矛盾检查',
                  '重复条目检查',
                ].map((t) => (
                  <label key={t}>
                    <input
                      type="checkbox"
                      checked={tasks.includes(t)}
                      onChange={() => choose(flip(tasks, t))}
                    />
                    {t}
                  </label>
                ))}
              </div>
            </fieldset>
            <label htmlFor="review-instruction">整理要求</label>
            <textarea
              id="review-instruction"
              rows={5}
              maxLength={4000}
              disabled={busy}
              value={instruction}
              onChange={(e) => write(e.target.value)}
              placeholder="例如：只检查组织和成员关系，区分机构与办公地点，保留人物原文。留空则全面复核。"
            />
            {!!source && (
              <label>
                <input
                  type="checkbox"
                  checked={include}
                  disabled={busy || source.length > 80000}
                  onChange={(e) => toggle(e.target.checked)}
                />{' '}
                参考模组原文{source.length > 80000 ? '（超过 8 万字，本次仅使用条目）' : ''}
              </label>
            )}
            <div>
              将向备团模型发送 {selected.length} 条笔记{include ? '和原文' : ''}
              及整理要求，可能产生费用。
            </div>
            <div className="row">
              <button onClick={close}>取消</button>
              <button
                style={goldBtn}
                disabled={busy || !selected.length}
                onClick={() => void submit()}
              >
                <LuSparkles />
                生成预览
              </button>
            </div>
          </>
        ) : (
          <>
            <h2>
              {preview.summary.length + proposals.length
                ? '待确认 · ' + (preview.summary.length + proposals.length) + ' 条'
                : '暂无建议修改'}
            </h2>
            {proposals.map(([id, to]) => (
              <label key={id}>
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={moves.has(id)}
                  onChange={() => {
                    const next = new Map(moves)
                    if (next.has(id)) next.delete(id)
                    else next.set(id, to)
                    move(next)
                  }}
                />
                合并 {m.entries.find((e) => e.id === id)?.name} →{' '}
                {m.entries.find((e) => e.id === to)?.name}
                {locked ? '（已有跑团存档，保留独立条目）' : ''}
              </label>
            ))}
            {!!preview.summary.length && (
              <button
                onClick={() => exclude(skip.length ? [] : preview.summary.map((x) => x.item.id))}
              >
                {skip.length ? '全选' : '取消全选'}
              </button>
            )}
            {preview.summary.map(({ item, old, lines }) => (
              <section key={item.id} className="record-review fade-in">
                <div className="record-trigger">
                  <span className="record-kind">{old ? '修改' : '新增'}</span>
                  <input
                    type="checkbox"
                    aria-label={'应用 ' + item.name}
                    checked={!skip.includes(item.id)}
                    onChange={() => exclude(flip(skip, item.id))}
                  />
                  <strong>{item.name}</strong>
                </div>
                <div className="record-meta">
                  <RecordMeta entry={item} />
                  {!item.secret && <span>公开</span>}
                </div>
                {old && changedValues(old, item) && <div role="alert">数值有变化，请核对原文</div>}
                {lines.map(({ label, before, value }, i) => {
                  const field = Object.entries(labels).find(([, v]) => v === label)?.[0]
                  const key = item.id + '/' + field
                  const display = (v: string) =>
                    !v ? (
                      '（空）'
                    ) : label === '披露条件' ? (
                      <Disclosure value={v} />
                    ) : (
                      <RecordText text={v} />
                    )
                  return (
                    <div key={i} className="record-diff">
                      <strong>
                        {old && field && (
                          <input
                            aria-label={label}
                            type="checkbox"
                            disabled={skip.includes(item.id)}
                            checked={!skip.includes(item.id) && !skip.includes(key)}
                            onChange={() => exclude(flip(skip, key))}
                          />
                        )}
                        {label}
                      </strong>
                      <div>
                        {before !== undefined && (
                          <div className="record-old">
                            <span>原</span>
                            <div>{display(before)}</div>
                          </div>
                        )}
                        <div className="record-new">
                          <span>新</span>
                          <div>{display(value)}</div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </section>
            ))}
            <div className="row">
              <button onClick={() => show(undefined)}>修改要求</button>
              <button onClick={close}>取消</button>
              {(moves.size > 0 || preview.summary.some((x) => !skip.includes(x.item.id))) && (
                <button style={goldBtn} onClick={accept}>
                  应用并自动保存
                </button>
              )}
            </div>
          </>
        )}
        <Floating text={busy ? 'AI 整理中…' : error} busy={busy} error={!!error} />
      </div>
    </PrepDialog>
  )
}
