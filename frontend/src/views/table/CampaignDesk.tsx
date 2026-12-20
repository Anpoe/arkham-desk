import { useRef, useState } from 'react'
import { LuCheck, LuSparkles } from 'react-icons/lu'
import Memory from './CampaignMemory'
import { goldBtn } from '../../components/characters/characterStyles'
import type { Module, Session, Entry } from './store'
import type { Story } from './story'
import { storyKey } from './story'
import { campaignMap, globalNames, statusOf, manualMap } from './campaign'
import PrepDialog from './PrepDialog'
import NoteMap from './NoteMap'

export default function CampaignDesk({
  story,
  members,
  sessions,
  initial,
  close,
  save,
  saveModule,
  open,
  batch,
}: {
  story: Story
  members: Module[]
  sessions: Session[]
  initial: string
  close: () => void
  save: (story: Story) => void
  saveModule: (m: Module) => void
  open: (id: string, entry?: string) => void
  batch: (chapters: Module[]) => void
}) {
  const [tab, show] = useState(initial)
  const [q, search] = useState('')
  const eligible = members.filter(
    (m) => m.source?.trim() || m.documents?.some((d) => d.text.trim())
  )
  const [ids, select] = useState(
    () =>
      new Set(
        eligible
          .filter((m) => m.prep || (!m.entries.length && statusOf(m) === '未备团'))
          .map((m) => m.id)
      )
  )
  const action = useRef<(() => void) | null>(null)
  const selected = eligible.filter((m) => ids.has(m.id))
  const timeline = members.flatMap((m) =>
    m.entries
      .filter((e) => ['事件', '时间线'].includes(e.kind) || e.when)
      .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
      .map((e) => ({ m, e }))
  )
  const names = globalNames(members)
  const shared = new Map<string, { m: Module; e: Entry }[]>()
  for (const m of members)
    for (const e of m.entries) {
      const key = storyKey(m, e)
      if (!shared.has(key)) shared.set(key, [])
      shared.get(key)!.push({ m, e })
    }
  const links = [...shared.values()].filter((rows) => rows.length > 1)
  return (
    <PrepDialog
      title={story.name}
      close={() => {
        close()
        action.current?.()
      }}
    >
      {(dismiss) => {
        function visit(m: string, e?: string) {
          action.current = () => open(m, e)
          dismiss()
        }
        return (
          <div className="story-form">
            <div className="row prep-tabs">
              {(story.campaign
                ? ['全局资料', '跨章关联', '关系图', '时间线', '战役记忆', '按章备团']
                : ['全局资料', '跨章关联', '时间线']
              ).map((t) => (
                <button key={t} aria-pressed={tab === t} onClick={() => show(t)}>
                  {t}
                </button>
              ))}
            </div>
            <div key={tab} className="story-form fade-in">
              {tab === '全局资料' && (
                <>
                  <h2>战役概览</h2>
                  <textarea
                    rows={5}
                    title="备团时会取概览前 6000 字作为背景参考"
                    aria-description="备团时会取概览前 6000 字作为背景参考"
                    aria-label="战役概览"
                    placeholder="背景、核心真相与贯穿全书的线索…"
                    value={story.overview ?? ''}
                    onChange={(e) => save({ ...story, overview: e.target.value })}
                  />
                  <div className="row">
                    <h2>全局索引 · {names.length}</h2>
                    <input
                      aria-label="搜索全局索引"
                      placeholder="名称或别名"
                      value={q}
                      onChange={(e) => search(e.target.value)}
                    />
                  </div>
                  <div className="story-options story-form">
                    {names
                      .filter((n) => [n.name, ...n.aliases].some((a) => a.includes(q.trim())))
                      .map((n) => (
                        <div className="row story-peers" key={n.kind + n.name}>
                          <small>{n.kind}</small>
                          <strong>{[n.name, ...n.aliases].join(' / ')}</strong>
                          {members.map((m) => {
                            const entry = m.entries.find(
                              (e) => e.kind === n.kind && e.name === n.name
                            )
                            if (
                              !entry &&
                              !m.chapterIndex?.some((o) =>
                                o.entities.some((e) => e.kind === n.kind && e.name === n.name)
                              )
                            )
                              return null
                            return (
                              <button key={m.id} onClick={() => visit(m.id, entry?.id)}>
                                {m.title}
                              </button>
                            )
                          })}
                        </div>
                      ))}
                  </div>
                </>
              )}
              {tab === '关系图' && (
                <NoteMap
                  entries={campaignMap(story, members)}
                  people={false}
                  planning={false}
                  change={(map) => save({ ...story, map: manualMap(map) })}
                  open={(e) => visit(e.id)}
                />
              )}
              {tab === '跨章关联' && (
                <>
                  {!links.length && <div className="prep-empty">暂无跨章引用</div>}
                  {links.map((rows) => (
                    <div className="story-form" key={storyKey(rows[0].m, rows[0].e)}>
                      <h2>
                        {rows[0].e.kind} · {rows[0].e.name}
                      </h2>
                      <div className="prep-saved">
                        {rows.map(({ m, e }) => {
                          const found = sessions.some(
                            (s) =>
                              s.moduleId === m.id &&
                              (s.state.known.some((k) => k.id === e.id) ||
                                s.state.discoveries?.[e.id]?.length)
                          )
                          return (
                            <button key={m.id} onClick={() => visit(m.id, e.id)}>
                              <strong>{m.title}</strong>
                              <small>
                                {found ? '存档有发现记录' : e.secret ? '未公开' : '已公开'}
                              </small>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </>
              )}
              {tab === '时间线' && (
                <div className="prep-saved">
                  {!timeline.length && <div className="prep-empty">暂无事件</div>}
                  {timeline.map(({ m, e }) => (
                    <button key={m.id + e.id} onClick={() => visit(m.id, e.id)}>
                      <small>{m.title}</small>
                      <strong>{e.name}</strong>
                      <span>{e.when}</span>
                    </button>
                  ))}
                </div>
              )}
              {tab === '战役记忆' && (
                <Memory members={members} story={story} sessions={sessions} save={saveModule} />
              )}
              {tab === '按章备团' && (
                <>
                  <div className="row">
                    <h2>
                      已选 {selected.length} / {eligible.length} 章
                    </h2>
                    <button
                      onClick={() =>
                        select(
                          new Set(
                            selected.length === eligible.length ? [] : eligible.map((m) => m.id)
                          )
                        )
                      }
                    >
                      {selected.length === eligible.length ? '取消全选' : '全选'}
                    </button>
                  </div>
                  <div className="prep-saved story-options">
                    {members.map((m) => (
                      <button
                        key={m.id}
                        disabled={!eligible.includes(m)}
                        aria-pressed={ids.has(m.id)}
                        onClick={() => {
                          const next = new Set(ids)
                          if (!next.delete(m.id)) next.add(m.id)
                          select(next)
                        }}
                      >
                        <strong>{m.title}</strong>
                        <small>
                          {!eligible.includes(m) ? '无原文' : m.prep ? '继续解析' : statusOf(m)}
                        </small>
                        {ids.has(m.id) && <LuCheck />}
                      </button>
                    ))}
                  </div>
                  <div className="row">
                    <span>逐章追加条目，保留已有内容。</span>
                    <button
                      style={{ ...goldBtn, marginLeft: 'auto' }}
                      disabled={!selected.length}
                      onClick={() => {
                        action.current = () => batch(selected)
                        dismiss()
                      }}
                    >
                      <LuSparkles />
                      开始备团
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )
      }}
    </PrepDialog>
  )
}
