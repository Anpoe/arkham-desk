import DisclosureEditor from './DisclosureEditor'
import TagEditor from './TagEditor'
import NoteFacts from './NoteFacts'
import { useEffect, useState } from 'react'
import { LuX } from 'react-icons/lu'
import { characters } from '../../api'
import { compatible } from './sheet'
import type { Entry, Module } from './store'
export function NoteFields({
  m,
  entry: e,
  update,
  linkStory,
}: {
  m: Module
  entry: Entry
  linkStory?: () => void
  update: (patch: Partial<Entry>) => void
}) {
  const [cards, set] = useState<{ id: string; name: string }[]>([])
  const [failed, fail] = useState(false)
  useEffect(() => {
    if (e.kind !== '人物') return
    let live = true
    characters
      .list()
      .then((r) => {
        if (live) set(r.characters.filter((c) => compatible(m.system, c.schema_ref)))
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [e.kind, m.system])
  const links = e.links ?? []
  return (
    <div className="note-fields folio-fields">
      {e.kind === '人物' && (
        <>
          <label>
            身份
            <input
              aria-label="身份"
              value={e.identity ?? ''}
              onChange={(x) => update({ identity: x.target.value })}
            />
          </label>
          <label>
            关联角色卡
            <select
              aria-label="关联角色卡"
              value={e.characterId ?? ''}
              onChange={(x) => update({ characterId: x.target.value })}
            >
              <option value="">未关联</option>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            外貌
            <textarea
              rows={2}
              aria-label="外貌"
              value={e.appearance ?? ''}
              onChange={(x) => update({ appearance: x.target.value })}
            />
          </label>
          <label>
            目标
            <textarea
              rows={2}
              aria-label="目标"
              value={e.goal ?? ''}
              onChange={(x) => update({ goal: x.target.value })}
            />
          </label>
          {failed && <span role="alert">角色卡读取失败</span>}
        </>
      )}
      <div className="folio-meta-row">
        <TagEditor
          tags={e.tags ?? []}
          suggestions={
            m.system === 'dnd'
              ? e.kind === '宝藏与物品'
                ? ['魔法物品', '金币宝藏', '普通道具', '消耗品', '任务物品', '普通', '非普通', '稀有', '极稀有', '传说']
                : ['主线', '支线', '重要', '秘密', '待确认']
              : ['关键', '线索', '秘密', '待确认']
          }
          change={(tags) => update({ tags })}
        />
        <label className="folio-link-picker">
          <span>关联条目</span>
          <select
            aria-label="添加关联"
            value=""
            onChange={(x) => x.target.value === 'story-picker' ? linkStory?.() : update({ links: [...links, { to: x.target.value, label: '关联' }] })}
          >
            <option value="" disabled>
              选择要关联的条目…
            </option>
            {linkStory && <option value="story-picker">从故事集关联…</option>}
            {m.entries
              .filter((a) => a !== e)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.kind} · {a.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="folio-meta-divider" aria-hidden="true" />
      <DisclosureEditor
        system={m.system}
        value={e.disclosure ?? ''}
        change={(disclosure) => update({ disclosure })}
      />
      {(e.kind === '事件' || e.when || e.order != null) && (
        <>
          <label>
            发生时间
            <input
              aria-label="发生时间"
              placeholder="例如：第一天黄昏 / 午夜"
              value={e.when ?? ''}
              onChange={(x) => update({ when: x.target.value })}
            />
          </label>
          <label>
            时间线顺序
            <input
              aria-label="时间线顺序"
              type="number"
              placeholder="数字越小越靠前"
              value={e.order ?? ''}
              onChange={(x) =>
                update({ order: x.target.value ? Math.trunc(+x.target.value) : undefined })
              }
            />
          </label>
        </>
      )}
      {!!e.facts?.length && <NoteFacts m={m} entry={e} update={update} />}
      {links.map((l, i) => (
        <div key={i} className="note-rel">
          <span>→ {m.entries.find((a) => a.id === l.to)?.name}</span>
          <input
            aria-label="关系名称"
            value={l.label}
            onChange={(x) =>
              update({
                links: links.map((a, j) => (i === j ? { ...a, label: x.target.value } : a)),
              })
            }
          />
          <button
            aria-label="移除关联"
            onClick={() => update({ links: links.filter((_, j) => i !== j) })}
          >
            <LuX />
          </button>
        </div>
      ))}
    </div>
  )
}
