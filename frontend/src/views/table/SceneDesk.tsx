import { useMemo, useState } from 'react'
import {
  LuArrowRight,
  LuBookOpen,
  LuChevronDown,
  LuChevronRight,
  LuClock,
  LuFilm,
  LuGitBranch,
  LuLayers,
  LuLink2,
  LuLock,
  LuMapPin,
  LuPackageOpen,
  LuPencilLine,
  LuPlus,
  LuWaypoints,
} from 'react-icons/lu'
import { buildSceneBundle, buildSceneTree, linkEntryToScene } from './sceneTree'
import type { Entry, Module } from './store'
import './sceneDesk.css'

type Props = {
  m: Module
  edit: (patch: Partial<Module>) => void
  inspect: (e: Entry) => void
  openEdit: (e: Entry) => void
  create: (category?: string) => void
  openGraph: () => void
  onOpenLibrary: () => void
}

function splitSceneSections(text: string): { label?: string; body: string }[] {
  const cleaned = text.replace(/(^|\r?\n)【第\s*\d+\s*页】\s*/g, '$1').trim()
  if (!cleaned) return []
  const parts = cleaned.split(/\r?\n(?=【[^】\n]{1,32}】)/)
  return parts
    .map((part) => {
      const m = part.match(/^【([^】\n]{1,32})】\s*/)
      return m
        ? { label: m[1], body: part.slice(m[0].length).trim() }
        : { body: part.trim() }
    })
    .filter((p) => p.body)
}

export default function SceneDesk({
  m,
  edit,
  inspect,
  openEdit,
  create,
  openGraph,
  onOpenLibrary,
}: Props) {
  const entries = m.entries
  const tree = useMemo(() => buildSceneTree(entries), [entries])
  const [selected, setSelected] = useState<string>(() => tree.scenes[0]?.id ?? '__overview__')
  const [query, setQuery] = useState('')
  const [secretOpen, setSecretOpen] = useState(false)
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachQuery, setAttachQuery] = useState('')
  const [railOpen, setRailOpen] = useState(false)

  const currentScene =
    selected !== '__overview__' && selected !== '__unassigned__'
      ? tree.scenes.find((s) => s.id === selected) ?? tree.scenes[0]
      : undefined
  const activeKey =
    selected === '__overview__' || selected === '__unassigned__'
      ? selected
      : currentScene?.id ?? '__overview__'

  const bundle = useMemo(
    () => (currentScene ? buildSceneBundle(entries, currentScene) : null),
    [entries, currentScene]
  )

  const q = query.trim().toLowerCase()
  const filteredGroups = useMemo(() => {
    if (!q) return tree.groups
    return tree.groups
      .map((g) => {
        const locHit = g.location?.name.toLowerCase().includes(q)
        const scenes = g.scenes.filter((s) => {
          if (locHit || s.name.toLowerCase().includes(q) || s.text.toLowerCase().includes(q)) {
            return true
          }
          return entries.some(
            (e) =>
              e.name.toLowerCase().includes(q) &&
              (tree.sceneAppearances.get(e.id) ?? []).some((x) => x.id === s.id)
          )
        })
        return { ...g, scenes }
      })
      .filter((g) => g.scenes.length > 0)
  }, [q, tree.groups, tree.sceneAppearances, entries])

  const attachCandidates = useMemo(() => {
    if (!currentScene) return []
    const linked = new Set((currentScene.links ?? []).map((l) => l.to))
    const aq = attachQuery.trim().toLowerCase()
    return entries.filter(
      (e) =>
        e.id !== currentScene.id &&
        e.kind !== '场景' &&
        !linked.has(e.id) &&
        (!aq || e.name.toLowerCase().includes(aq) || e.kind.toLowerCase().includes(aq))
    )
  }, [entries, currentScene, attachQuery])

  function selectScene(id: string) {
    setSelected(id)
    setSecretOpen(false)
    setAttachOpen(false)
    setRailOpen(false)
  }

  function handleAttach(sceneId: string, targetId: string) {
    edit({ entries: linkEntryToScene(entries, sceneId, targetId) })
  }

  function sceneCountsText(s: Entry) {
    const b = buildSceneBundle(entries, s)
    const parts: string[] = []
    if (b.counts.people) parts.push(`${b.counts.people}人`)
    if (b.counts.threats) parts.push(`${b.counts.threats}怪`)
    if (b.counts.objects) parts.push(`${b.counts.objects}物`)
    if (b.counts.clues) parts.push(`${b.counts.clues}线索`)
    if (b.counts.events) parts.push(`${b.counts.events}事件`)
    return parts.join(' · ') || '待关联内容'
  }

  return (
    <div className="scene-desk">
      <button
        type="button"
        className="scene-mobile-toggle"
        aria-expanded={railOpen}
        onClick={() => setRailOpen(!railOpen)}
      >
        <LuFilm size={15} />
        {railOpen ? '收起场景目录' : '场景目录'}
      </button>

      <aside className={'scene-desk-rail' + (railOpen ? '' : ' collapsed')} aria-label="场景目录">
        <input
          type="search"
          aria-label="搜索场景或关联内容"
          placeholder="搜索场景、地点、人物、线索"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="scene-rail-quick">
          <button
            type="button"
            className="scene-rail-btn"
            aria-current={activeKey === '__overview__' ? 'true' : undefined}
            onClick={() => selectScene('__overview__')}
          >
            <LuBookOpen size={14} />
            总览
          </button>
          <button type="button" className="scene-rail-btn" onClick={openGraph}>
            <LuWaypoints size={14} />
            规划图
          </button>
        </div>

        <button type="button" className="scene-rail-btn" onClick={() => create('场景')}>
          <LuPlus size={14} />
          新建场景
        </button>

        {filteredGroups.map((group) => (
          <div className="scene-rail-group" key={group.location?.id ?? '__none__'}>
            <div className="scene-rail-loc">
              <LuMapPin size={12} />
              <span>{group.location?.name ?? '未绑定地点'}</span>
            </div>
            {group.scenes.map((s) => (
              <button
                type="button"
                key={s.id}
                className="scene-rail-scene"
                aria-current={activeKey === s.id ? 'true' : undefined}
                onClick={() => selectScene(s.id)}
              >
                <strong>
                  {s.order != null ? `${s.order}. ` : s.page != null ? `p.${s.page} ` : ''}
                  {s.name}
                </strong>
                <small>{sceneCountsText(s)}</small>
              </button>
            ))}
          </div>
        ))}

        {!filteredGroups.length && q && (
          <small style={{ color: 'var(--text-dim)', padding: '6px' }}>没有匹配的场景</small>
        )}

        {tree.unassigned.length > 0 && (
          <div className="scene-rail-group">
            <button
              type="button"
              className="scene-rail-btn"
              aria-current={activeKey === '__unassigned__' ? 'true' : undefined}
              onClick={() => selectScene('__unassigned__')}
            >
              <LuPackageOpen size={14} />
              未归属条目 ({tree.unassigned.length})
            </button>
          </div>
        )}
      </aside>

      <main className="scene-desk-main">
        {activeKey === '__overview__' ? (
          <section className="scene-stage" key="__overview__">
            <div className="scene-stage-head">
              <div className="scene-stage-title">
                <h2>模组总览</h2>
                <div className="scene-meta-row">
                  <span className="scene-chip scene-chip-muted">{tree.scenes.length} 个场景</span>
                  <span className="scene-chip scene-chip-muted">{entries.length} 条记录</span>
                </div>
              </div>
              <div className="scene-stage-actions">
                <button type="button" onClick={onOpenLibrary}>
                  进入资料库
                </button>
                <button type="button" onClick={() => create('场景')}>
                  <LuPlus size={14} />
                  新建场景
                </button>
              </div>
            </div>
            {tree.overview.length > 0 ? (
              <div className="scene-entity-grid">
                {tree.overview.map((e) => (
                  <button
                    type="button"
                    key={e.id}
                    className="scene-entity-card"
                    onClick={() => inspect(e)}
                  >
                    <div className="scene-entity-card-top">
                      <strong>{e.name}</strong>
                      <span className="scene-entity-source">{e.kind}</span>
                    </div>
                    <span>{e.text || '点击查看详情'}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="scene-empty">
                <span>暂无概览、导入或真相条目</span>
                <button type="button" onClick={onOpenLibrary}>
                  前往资料库整理
                </button>
              </div>
            )}
          </section>
        ) : activeKey === '__unassigned__' ? (
          <section className="scene-stage" key="__unassigned__">
            <div className="scene-stage-head">
              <div className="scene-stage-title">
                <h2>未归属场景的条目</h2>
                <small style={{ color: 'var(--text-dim)' }}>
                  这些条目目前既没有直连场景，也没有通过地点或事件关联到场景
                </small>
              </div>
            </div>
            <div className="scene-entity-grid">
              {tree.unassigned.map((e) => (
                <div className="scene-entity-card" key={e.id} style={{ cursor: 'default' }}>
                  <div className="scene-entity-card-top">
                    <button
                      type="button"
                      style={{
                        background: 'none',
                        border: 0,
                        padding: 0,
                        color: 'var(--text)',
                        cursor: 'pointer',
                        fontWeight: 600,
                        textAlign: 'left',
                      }}
                      onClick={() => inspect(e)}
                    >
                      {e.name}
                    </button>
                    <span className="scene-entity-source">{e.kind}</span>
                  </div>
                  <span>{e.text || '无摘要'}</span>
                  {tree.scenes.length > 0 && (
                    <select
                      aria-label={`将${e.name}归属到场景`}
                      defaultValue=""
                      onChange={(ev) => {
                        if (ev.target.value) handleAttach(ev.target.value, e.id)
                      }}
                    >
                      <option value="">一键归属到场景…</option>
                      {tree.scenes.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          </section>
        ) : bundle ? (
          <section className="scene-stage" key={bundle.scene.id}>
            <div className="scene-stage-head">
              <div className="scene-stage-title">
                <h2>{bundle.scene.name}</h2>
                <div className="scene-meta-row">
                  {bundle.locations.map((loc) => (
                    <button
                      type="button"
                      key={loc.id}
                      className="scene-chip"
                      onClick={() => inspect(loc)}
                    >
                      <LuMapPin size={12} />
                      {loc.name}
                    </button>
                  ))}
                  {bundle.scene.order != null && (
                    <span className="scene-chip scene-chip-muted">顺序 {bundle.scene.order}</span>
                  )}
                  {bundle.scene.page != null && (
                    <span className="scene-chip scene-chip-muted">第 {bundle.scene.page} 页</span>
                  )}
                </div>
              </div>
              <div className="scene-stage-actions">
                <button
                  type="button"
                  aria-expanded={attachOpen}
                  onClick={() => setAttachOpen(!attachOpen)}
                >
                  <LuLink2 size={14} />
                  关联条目
                </button>
                <button type="button" onClick={() => openEdit(bundle.scene)}>
                  <LuPencilLine size={14} />
                  编辑
                </button>
              </div>
            </div>

            {attachOpen && (
              <div className="scene-attach-panel" role="region" aria-label="关联条目到当前场景">
                <input
                  type="search"
                  aria-label="筛选要关联的条目"
                  placeholder="搜索人物、怪物、物品、线索、地点或事件"
                  value={attachQuery}
                  onChange={(e) => setAttachQuery(e.target.value)}
                />
                <div className="scene-attach-list">
                  {attachCandidates.slice(0, 24).map((e) => (
                    <button
                      type="button"
                      key={e.id}
                      className="scene-attach-item"
                      onClick={() => handleAttach(bundle.scene.id, e.id)}
                    >
                      <span>
                        {e.kind} · {e.name}
                      </span>
                      <LuPlus size={13} />
                    </button>
                  ))}
                  {!attachCandidates.length && (
                    <small style={{ color: 'var(--text-dim)' }}>没有更多可关联条目</small>
                  )}
                </div>
              </div>
            )}

            {bundle.scene.text && (() => {
              const sections = splitSceneSections(bundle.scene.text)
              if (sections.length === 1 && !sections[0].label) {
                return <div className="scene-readaloud">{sections[0].body}</div>
              }
              return (
                <div className="scene-copy-grid">
                  {sections.map((sec, idx) => (
                    <div
                      key={`${sec.label ?? 'body'}-${idx}`}
                      className={
                        sec.label && /朗读|场景描述/.test(sec.label)
                          ? 'scene-readaloud'
                          : 'scene-copy-block'
                      }
                    >
                      {sec.label && <h4>{sec.label}</h4>}
                      <p>{sec.body}</p>
                    </div>
                  ))}
                </div>
              )
            })()}

            {bundle.scene.disclosure && (
              <div className="scene-secret-box">
                <button
                  type="button"
                  className="scene-secret-toggle"
                  aria-expanded={secretOpen}
                  onClick={() => setSecretOpen(!secretOpen)}
                >
                  <LuLock size={13} />
                  {secretOpen ? <LuChevronDown size={14} /> : <LuChevronRight size={14} />}
                  <span>GM 秘密与披露条件</span>
                </button>
                {secretOpen && <div className="scene-secret-body">{bundle.scene.disclosure}</div>}
              </div>
            )}

            {bundle.eventLanes.length > 0 && (
              <div className="scene-section">
                <div className="scene-section-head">
                  <h3>
                    <LuClock size={14} />
                    场景事件流
                  </h3>
                  <small>相同顺序号表示同时发生</small>
                </div>
                <div className="scene-timeline">
                  {bundle.eventLanes.map((lane) => {
                    const parallel = lane.events.length > 1
                    return (
                      <div className="scene-lane" key={String(lane.order ?? 'none')}>
                        <span className={'scene-lane-badge' + (parallel ? ' parallel' : '')}>
                          {lane.order != null ? `#${lane.order}` : '待排序'}
                          {parallel ? ' · 同时' : ''}
                        </span>
                        <div className="scene-lane-cards">
                          {lane.events.map(({ entry: ev, refs }) => (
                            <button
                              type="button"
                              key={ev.id}
                              className="scene-event-card"
                              onClick={() => inspect(ev)}
                            >
                              <strong>{ev.name}</strong>
                              <p>{ev.when ? `${ev.when} · ` : ''}{ev.text}</p>
                              {refs.length > 0 && (
                                <small style={{ color: 'var(--gold)' }}>
                                  {refs.map((r) => r.entry.name).join(' · ')}
                                </small>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {bundle.entityGroups.length > 0 && (
              <div className="scene-section">
                <div className="scene-section-head">
                  <h3>
                    <LuLayers size={14} />
                    本幕关联要素
                  </h3>
                  <small>已自动合并本场景、事件与所属地点</small>
                </div>
                <div className="scene-entity-grid">
                  {bundle.entityGroups.map((group) => (
                    <div className="scene-entity-group" key={group.key}>
                      <div className="scene-section-head">
                        <h3>{group.title}</h3>
                        <small>{group.items.length}</small>
                      </div>
                      {group.items.map(({ entry: item, layer, via }) => (
                        <button
                          type="button"
                          key={item.id}
                          className="scene-entity-card"
                          onClick={() => inspect(item)}
                        >
                          <div className="scene-entity-card-top">
                            <strong>{item.name}</strong>
                            {layer !== 'scene' && via && (
                              <span className="scene-entity-source">
                                {layer === 'event' ? `事件·${via}` : `地点·${via}`}
                              </span>
                            )}
                          </div>
                          <span>
                            {item.identity || item.appearance || item.text || '点击查看详情'}
                          </span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {bundle.unlinkedMentions.length > 0 && (
              <div className="scene-section">
                <div className="scene-section-head">
                  <h3>正文提及 · 尚未连线</h3>
                  <small>点击 + 一键建立正式关联</small>
                </div>
                <div className="scene-mentions">
                  {bundle.unlinkedMentions.map((item) => (
                    <span className="scene-mention-chip" key={item.id}>
                      <button type="button" onClick={() => inspect(item)}>
                        {item.kind} · {item.name}
                      </button>
                      <button
                        type="button"
                        aria-label={`关联${item.name}`}
                        title="关联到此场景"
                        onClick={() => handleAttach(bundle.scene.id, item.id)}
                      >
                        <LuPlus size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {bundle.branches.length > 0 && (
              <div className="scene-branches" aria-label="下一幕与分支跳转">
                {bundle.branches.map((b, i) => (
                  <button
                    type="button"
                    key={`${b.to.id}-${i}`}
                    className="scene-branch-btn"
                    onClick={() =>
                      b.to.kind === '场景' ? selectScene(b.to.id) : inspect(b.to)
                    }
                  >
                    <LuGitBranch size={14} />
                    <small>{b.label}</small>
                    <LuArrowRight size={13} />
                    <span>{b.to.name}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : (
          <div className="scene-empty">
            <LuFilm size={24} />
            <strong>还没有「场景」条目</strong>
            <span>新建一个场景开始按幕备团，或先去资料库管理现有条目</span>
            <div className="scene-stage-actions">
              <button type="button" onClick={() => create('场景')}>
                <LuPlus size={14} />
                新建场景
              </button>
              <button type="button" onClick={onOpenLibrary}>
                进入资料库
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
