import { useEffect, useMemo, useState } from 'react'
import {
  LuArrowRight,
  LuBookOpen,
  LuCheck,
  LuChevronDown,
  LuChevronLeft,
  LuChevronRight,
  LuClock,
  LuFilm,
  LuFlag,
  LuGitBranch,
  LuImage,
  LuLayers,
  LuLink2,
  LuListOrdered,
  LuLock,
  LuMapPin,
  LuPackageOpen,
  LuPencilLine,
  LuPlus,
  LuRotateCcw,
} from 'react-icons/lu'
import { mediaUrl } from '../../api'
import PrepDialog from './PrepDialog'
import type { Attachment } from './moduleResources'
import {
  buildSceneBundle,
  buildSceneTree,
  getLocationPath,
  linkEntryToScene,
  reorderScenes,
  type SceneLocationNode,
} from './sceneTree'
import type { Entry, Module } from './store'
import './sceneDesk.css'

type Props = {
  m: Module
  edit: (patch: Partial<Module>) => void
  inspect: (e: Entry) => void
  openEdit: (e: Entry) => void
  create: (category?: string) => void
  openGraph?: () => void
  onOpenLibrary: () => void
}

type RunProgress = {
  doneScenes: string[]
  triggeredEvents: string[]
}

const EMPTY_PROGRESS: RunProgress = { doneScenes: [], triggeredEvents: [] }

function storageKey(moduleId: string) {
  return `arkham:scene-progress:${moduleId}`
}

function loadProgress(moduleId: string): RunProgress {
  try {
    const raw = window.localStorage.getItem(storageKey(moduleId))
    if (!raw) return EMPTY_PROGRESS
    const parsed = JSON.parse(raw) as Partial<RunProgress>
    return {
      doneScenes: Array.isArray(parsed.doneScenes) ? parsed.doneScenes : [],
      triggeredEvents: Array.isArray(parsed.triggeredEvents) ? parsed.triggeredEvents : [],
    }
  } catch {
    return EMPTY_PROGRESS
  }
}

function assetSrc(a: Attachment) {
  return mediaUrl(
    a.id.startsWith('draft-')
      ? '/table/media/draft/' + encodeURIComponent(a.id)
      : '/maps/' + encodeURIComponent(a.id) + '/file'
  )
}

function splitSceneSections(text: string): { label?: string; body: string }[] {
  const cleaned = text.replace(/(^|\r?\n)【第\s*\d+\s*页】\s*/g, '$1').trim()
  if (!cleaned) return []
  const parts = cleaned.split(/\r?\n(?=【[^】\n]{1,32}】)/)
  return parts
    .map((part) => {
      const m = part.match(/^【([^】\n]{1,32})】\s*/)
      return m ? { label: m[1], body: part.slice(m[0].length).trim() } : { body: part.trim() }
    })
    .filter((p) => p.body)
}

type DisclosureRow =
  | { kind: 'rule'; grade: string; condition: string; result: string }
  | { kind: 'text'; raw: string }

function parseDisclosureRows(text: string): DisclosureRow[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((raw) => {
      const m = raw.match(/^\[([^\]]+)\]\s*(.+?)\s*→\s*(.+)$/)
      if (m) {
        return { kind: 'rule', grade: m[1].trim(), condition: m[2].trim(), result: m[3].trim() }
      }
      return { kind: 'text', raw }
    })
}

export default function SceneDesk({
  m,
  edit,
  inspect,
  openEdit,
  create,
  onOpenLibrary,
}: Props) {
  const entries = m.entries
  const tree = useMemo(() => buildSceneTree(entries), [entries])
  const overviewEntries = useMemo(() => entries.filter((e) => e.kind === '概览'), [entries])
  const introEntries = useMemo(() => entries.filter((e) => e.kind === '导入'), [entries])
  const endingEntries = useMemo(() => entries.filter((e) => e.kind === '结局'), [entries])

  const [selected, setSelected] = useState<string>(
    () =>
      tree.scenes[0]?.id ??
      introEntries[0]?.id ??
      overviewEntries[0]?.id ??
      endingEntries[0]?.id ??
      '__unassigned__'
  )
  const [query, setQuery] = useState('')
  const [railMode, setRailMode] = useState<'order' | 'location'>('order')
  const [introOpen, setIntroOpen] = useState(false)
  const [endingsOpen, setEndingsOpen] = useState(false)
  const [collapsedLocs, setCollapsedLocs] = useState<string[]>([])
  const [secretOpen, setSecretOpen] = useState(false)
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachQuery, setAttachQuery] = useState('')
  const [railOpen, setRailOpen] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropId, setDropId] = useState<string | null>(null)
  const [lightbox, setLightbox] = useState<Attachment | null>(null)
  const [newEventOpen, setNewEventOpen] = useState(false)
  const [newEventName, setNewEventName] = useState('')
  const [newEventOrder, setNewEventOrder] = useState('1')
  const [newEventWhen, setNewEventWhen] = useState('')
  const [newEventText, setNewEventText] = useState('')
  const [progress, setProgress] = useState<RunProgress>(() => loadProgress(m.id))

  useEffect(() => {
    setProgress(loadProgress(m.id))
  }, [m.id])

  function updateProgress(updater: (prev: RunProgress) => RunProgress) {
    setProgress((prev) => {
      const next = updater(prev)
      try {
        window.localStorage.setItem(storageKey(m.id), JSON.stringify(next))
      } catch {
        // ignore storage quota errors
      }
      return next
    })
  }

  function toggleSceneDone(sceneId: string) {
    updateProgress((prev) => ({
      ...prev,
      doneScenes: prev.doneScenes.includes(sceneId)
        ? prev.doneScenes.filter((id) => id !== sceneId)
        : [...prev.doneScenes, sceneId],
    }))
  }

  function toggleEventTriggered(eventId: string) {
    updateProgress((prev) => ({
      ...prev,
      triggeredEvents: prev.triggeredEvents.includes(eventId)
        ? prev.triggeredEvents.filter((id) => id !== eventId)
        : [...prev.triggeredEvents, eventId],
    }))
  }

  function resetProgress() {
    if (!window.confirm('清空本场带团进度标记吗？（不会修改任何备团原文）')) return
    updateProgress(() => EMPTY_PROGRESS)
  }

  const selectedBookend = useMemo(
    () => [...overviewEntries, ...introEntries, ...endingEntries].find((e) => e.id === selected),
    [overviewEntries, introEntries, endingEntries, selected]
  )

  const currentScene =
    selected !== '__unassigned__' && !selectedBookend
      ? (tree.scenes.find((s) => s.id === selected) ?? tree.scenes[0])
      : undefined

  const activeKey =
    selected === '__unassigned__'
      ? '__unassigned__'
      : selectedBookend
        ? selectedBookend.id
        : (currentScene?.id ?? '')

  const currentIndex = currentScene ? tree.scenes.findIndex((s) => s.id === currentScene.id) : -1
  const prevScene = currentIndex > 0 ? tree.scenes[currentIndex - 1] : undefined
  const nextScene =
    currentIndex >= 0 && currentIndex < tree.scenes.length - 1
      ? tree.scenes[currentIndex + 1]
      : undefined

  const bundle = useMemo(
    () => (currentScene ? buildSceneBundle(entries, currentScene) : null),
    [entries, currentScene]
  )

  const sceneAssets = useMemo(() => {
    if (!bundle || !m.assets?.length) return []
    const ids = new Set<string>([
      bundle.scene.id,
      ...bundle.locations.map((l) => l.id),
      ...bundle.eventLanes.flatMap((lane) => lane.events.map((ev) => ev.entry.id)),
      ...bundle.entityGroups.flatMap((g) => g.items.map((i) => i.entry.id)),
    ])
    const seen = new Set<string>()
    return m.assets.filter((a) => {
      if (!a.entryId || !ids.has(a.entryId) || seen.has(a.id)) return false
      seen.add(a.id)
      return true
    })
  }, [bundle, m.assets])

  const q = query.trim().toLowerCase()
  const matchesScene = (s: Entry, locName = '') => {
    if (!q) return true
    if (
      locName.toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q) ||
      s.text.toLowerCase().includes(q)
    ) {
      return true
    }
    return entries.some(
      (e) =>
        e.name.toLowerCase().includes(q) &&
        (tree.sceneAppearances.get(e.id) ?? []).some((x) => x.id === s.id)
    )
  }

  const filteredIntro = useMemo(
    () =>
      !q
        ? introEntries
        : introEntries.filter(
            (e) => e.name.toLowerCase().includes(q) || e.text.toLowerCase().includes(q)
          ),
    [q, introEntries]
  )

  const filteredEndings = useMemo(
    () =>
      !q
        ? endingEntries
        : endingEntries.filter(
            (e) => e.name.toLowerCase().includes(q) || e.text.toLowerCase().includes(q)
          ),
    [q, endingEntries]
  )

  const filteredScenes = useMemo(
    () =>
      tree.scenes.filter((s) => {
        const locName =
          tree.groups.find((g) => g.scenes.some((x) => x.id === s.id))?.location?.name ?? ''
        return matchesScene(s, locName)
      }),
    [q, tree.scenes, tree.groups, tree.sceneAppearances, entries]
  )

  const filteredLocationTree = useMemo(() => {
    if (!q) return tree.locationTree
    function prune(node: SceneLocationNode): SceneLocationNode | null {
      const locHit = node.location?.name.toLowerCase().includes(q) ?? false
      const scenes = locHit
        ? node.scenes
        : node.scenes.filter((s) => matchesScene(s, node.location?.name ?? ''))
      const children = node.children
        .map((c) => prune(c))
        .filter((c): c is SceneLocationNode => !!c)
      if (!scenes.length && !children.length) return null
      return { ...node, scenes, children }
    }
    return tree.locationTree
      .map((n) => prune(n))
      .filter((n): n is SceneLocationNode => !!n)
  }, [q, tree.locationTree, tree.sceneAppearances, entries])

  function toggleLoc(locKey: string) {
    setCollapsedLocs((prev) =>
      prev.includes(locKey) ? prev.filter((k) => k !== locKey) : [...prev, locKey]
    )
  }

  function renderLocationNode(node: SceneLocationNode, depth = 0) {
    const locKey = node.location?.id ?? '__none__'
    const isOpen = !!q || !collapsedLocs.includes(locKey)
    const count =
      node.scenes.length +
      node.children.reduce(
        (sum, c) => sum + c.scenes.length + c.children.reduce((s2, cc) => s2 + cc.scenes.length, 0),
        0
      )
    return (
      <div className={depth === 0 ? 'scene-rail-group' : 'scene-loc-subtree'} key={locKey}>
        <button
          type="button"
          className="scene-rail-fold scene-loc-toggle"
          aria-expanded={isOpen}
          onClick={() => toggleLoc(locKey)}
        >
          {isOpen ? <LuChevronDown size={12} /> : <LuChevronRight size={12} />}
          <LuMapPin size={12} />
          <span>{node.location?.name ?? '未绑定地点'}</span>
          <small>{count}</small>
        </button>
        {isOpen && (
          <>
            {node.scenes.map((s) => renderRailScene(s, false))}
            {node.children.map((child) => renderLocationNode(child, depth + 1))}
          </>
        )}
      </div>
    )
  }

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

  const searchHits = useMemo(() => {
    if (!q) return []
    return entries
      .filter(
        (e) =>
          e.kind !== '场景' &&
          e.kind !== '概览' &&
          e.kind !== '导入' &&
          e.kind !== '结局' &&
          (e.name.toLowerCase().includes(q) || (e.identity ?? '').toLowerCase().includes(q))
      )
      .map((entry) => ({
        entry,
        scenes: tree.sceneAppearances.get(entry.id) ?? [],
      }))
      .filter((hit) => hit.scenes.length > 0)
      .slice(0, 8)
  }, [q, entries, tree.sceneAppearances])

  function selectItem(id: string) {
    setSelected(id)
    setSecretOpen(false)
    setAttachOpen(false)
    setNewEventOpen(false)
    setRailOpen(false)
  }

  function handleCreateEvent(scene: Entry) {
    const name = newEventName.trim()
    if (!name) return
    const parsedOrder = Number.parseInt(newEventOrder, 10)
    const order = Number.isFinite(parsedOrder) ? parsedOrder : undefined
    const eventId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `ev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const newEv: Entry = {
      id: eventId,
      kind: '事件',
      name,
      text: newEventText.trim() || name,
      when: newEventWhen.trim() || undefined,
      order,
      secret: true,
      links: [{ to: scene.id, label: '属于场景' }],
    }
    const next = entries.map((e) =>
      e.id === scene.id
        ? { ...e, links: [...(e.links ?? []), { to: eventId, label: '包含事件' }] }
        : e
    )
    edit({ entries: [...next, newEv] })
    setNewEventName('')
    setNewEventWhen('')
    setNewEventText('')
    setNewEventOpen(false)
  }

  function handleAttach(sceneId: string, targetId: string) {
    edit({ entries: linkEntryToScene(entries, sceneId, targetId) })
  }

  function handleDropScene(targetId: string) {
    if (!dragId || dragId === targetId) {
      setDragId(null)
      setDropId(null)
      return
    }
    const ids = tree.scenes.map((s) => s.id)
    const from = ids.indexOf(dragId)
    const to = ids.indexOf(targetId)
    if (from < 0 || to < 0) return
    const next = [...ids]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    edit({ entries: reorderScenes(entries, next) })
    setDragId(null)
    setDropId(null)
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

  const doneCount = tree.scenes.filter((s) => progress.doneScenes.includes(s.id)).length
  const hasProgress = progress.doneScenes.length > 0 || progress.triggeredEvents.length > 0

  function renderRailScene(s: Entry, draggable: boolean) {
    const isDone = progress.doneScenes.includes(s.id)
    const isDragging = dragId === s.id
    const isDropTarget = dropId === s.id && dragId !== s.id
    return (
      <button
        type="button"
        key={s.id}
        draggable={draggable}
        onDragStart={() => draggable && setDragId(s.id)}
        onDragOver={(e) => {
          if (!draggable || !dragId || dragId === s.id) return
          e.preventDefault()
          setDropId(s.id)
        }}
        onDragLeave={() => dropId === s.id && setDropId(null)}
        onDrop={(e) => {
          if (!draggable) return
          e.preventDefault()
          handleDropScene(s.id)
        }}
        onDragEnd={() => {
          setDragId(null)
          setDropId(null)
        }}
        className={
          'scene-rail-scene' +
          (isDone ? ' is-done' : '') +
          (isDragging ? ' is-dragging' : '') +
          (isDropTarget ? ' is-drop-target' : '')
        }
        aria-current={activeKey === s.id ? 'true' : undefined}
        onClick={() => selectItem(s.id)}
      >
        <span className="scene-rail-scene-title">
          <strong>
            {s.order != null ? `${s.order}. ` : s.page != null ? `p.${s.page} ` : ''}
            {s.name}
          </strong>
          {isDone && <LuCheck size={13} className="scene-done-icon" aria-label="已完成" />}
        </span>
        <small>{sceneCountsText(s)}</small>
      </button>
    )
  }

  function renderFormattedBody(text: string) {
    const sections = splitSceneSections(text)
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
            aria-pressed={railMode === 'order'}
            onClick={() => setRailMode('order')}
          >
            <LuListOrdered size={14} />
            顺序
          </button>
          <button
            type="button"
            className="scene-rail-btn"
            aria-pressed={railMode === 'location'}
            onClick={() => setRailMode('location')}
          >
            <LuMapPin size={14} />
            按地点
          </button>
        </div>

        <button type="button" className="scene-rail-btn" onClick={() => create('场景')}>
          <LuPlus size={14} />
          新建场景
        </button>

        {searchHits.length > 0 && (
          <div className="scene-rail-group">
            <div className="scene-rail-loc">
              <span>匹配条目</span>
            </div>
            {searchHits.map(({ entry, scenes }) => (
              <div className="scene-hit-card" key={entry.id}>
                <button
                  type="button"
                  className="scene-hit-name"
                  onClick={() => inspect(entry)}
                >
                  <strong>{entry.name}</strong>
                  <small>出现在 {scenes.length} 个场景</small>
                </button>
                <div className="scene-hit-scenes">
                  {scenes.map((s) => (
                    <button
                      type="button"
                      key={s.id}
                      className="scene-hit-jump"
                      onClick={() => selectItem(s.id)}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {(overviewEntries.length > 0 || filteredIntro.length > 0) && (
          <div className="scene-rail-group">
            <div className="scene-rail-head">
              {filteredIntro.length > 0 ? (
                <button
                  type="button"
                  className="scene-rail-fold"
                  aria-expanded={introOpen || !!q}
                  onClick={() => setIntroOpen(!introOpen)}
                >
                  {introOpen || q ? <LuChevronDown size={13} /> : <LuChevronRight size={13} />}
                  <LuBookOpen size={12} />
                  <span>开场</span>
                  <small>{filteredIntro.length}</small>
                </button>
              ) : (
                <div className="scene-rail-loc">
                  <LuBookOpen size={12} />
                  <span>开场</span>
                </div>
              )}
              {overviewEntries.length > 0 && (
                <button
                  type="button"
                  className="scene-rail-overview-btn"
                  aria-current={
                    overviewEntries.some((e) => e.id === activeKey) ? 'true' : undefined
                  }
                  onClick={() => selectItem(overviewEntries[0].id)}
                >
                  概览
                </button>
              )}
            </div>
            {(introOpen || !!q) &&
              filteredIntro.map((e) => (
                <button
                  type="button"
                  key={e.id}
                  className="scene-rail-scene"
                  aria-current={activeKey === e.id ? 'true' : undefined}
                  onClick={() => selectItem(e.id)}
                >
                  <span className="scene-rail-scene-title">
                    <strong>{e.name}</strong>
                  </span>
                  <small>{e.kind}</small>
                </button>
              ))}
          </div>
        )}

        {railMode === 'order' ? (
          <div className="scene-rail-group">
            <div className="scene-rail-loc">
              <span>场景（长按拖动排序）</span>
              <span className="scene-rail-progress">
                {doneCount}/{tree.scenes.length}
              </span>
            </div>
            {filteredScenes.map((s) => renderRailScene(s, !q))}
          </div>
        ) : (
          filteredLocationTree.map((node) => renderLocationNode(node, 0))
        )}

        {filteredEndings.length > 0 && (
          <div className="scene-rail-group">
            <div className="scene-rail-head">
              <button
                type="button"
                className="scene-rail-fold"
                aria-expanded={endingsOpen || !!q}
                onClick={() => setEndingsOpen(!endingsOpen)}
              >
                {endingsOpen || q ? <LuChevronDown size={13} /> : <LuChevronRight size={13} />}
                <LuFlag size={12} />
                <span>结局</span>
                <small>{filteredEndings.length}</small>
              </button>
            </div>
            {(endingsOpen || !!q) &&
              filteredEndings.map((e) => (
                <button
                  type="button"
                  key={e.id}
                  className="scene-rail-scene"
                  aria-current={activeKey === e.id ? 'true' : undefined}
                  onClick={() => selectItem(e.id)}
                >
                  <span className="scene-rail-scene-title">
                    <strong>{e.name}</strong>
                  </span>
                  <small>{e.kind}</small>
                </button>
              ))}
          </div>
        )}

        {!filteredIntro.length &&
          !filteredEndings.length &&
          ((railMode === 'order' && !filteredScenes.length) ||
            (railMode === 'location' && !filteredLocationTree.length)) &&
          q && <small style={{ color: 'var(--text-dim)', padding: '6px' }}>没有匹配的内容</small>}

        {tree.unassigned.length > 0 && (
          <div className="scene-rail-group">
            <button
              type="button"
              className="scene-rail-btn"
              aria-current={activeKey === '__unassigned__' ? 'true' : undefined}
              onClick={() => selectItem('__unassigned__')}
            >
              <LuPackageOpen size={14} />
              未归属条目 ({tree.unassigned.length})
            </button>
          </div>
        )}

        {hasProgress && (
          <div className="scene-rail-group">
            <button type="button" className="scene-rail-btn" onClick={resetProgress}>
              <LuRotateCcw size={13} />
              重置本场进度
            </button>
          </div>
        )}
      </aside>

      <main className="scene-desk-main">
        {activeKey === '__unassigned__' ? (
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
                <div className="scene-entity-card scene-unassigned-card" key={e.id}>
                  <button
                    type="button"
                    className="scene-unassigned-open"
                    onClick={() => inspect(e)}
                  >
                    <div className="scene-entity-card-top">
                      <strong>{e.name}</strong>
                      <span className="scene-entity-source">{e.kind}</span>
                    </div>
                    <span>{e.text || '点击查看条目明细'}</span>
                  </button>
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
        ) : selectedBookend ? (
          <section className="scene-stage" key={selectedBookend.id}>
            <div className="scene-stage-head">
              <div className="scene-stage-title">
                <h2>{selectedBookend.name}</h2>
                <div className="scene-meta-row">
                  <span className="scene-chip scene-chip-muted">{selectedBookend.kind}</span>
                  {selectedBookend.page != null && (
                    <span className="scene-chip scene-chip-muted">
                      第 {selectedBookend.page} 页
                    </span>
                  )}
                </div>
              </div>
              <div className="scene-stage-actions">
                <button type="button" onClick={() => openEdit(selectedBookend)}>
                  <LuPencilLine size={14} />
                  编辑
                </button>
              </div>
            </div>
            {selectedBookend.text && renderFormattedBody(selectedBookend.text)}
          </section>
        ) : bundle ? (
          <section className="scene-stage" key={bundle.scene.id}>
            <div className="scene-stage-head">
              <div className="scene-stage-title">
                <h2>{bundle.scene.name}</h2>
                <div className="scene-meta-row">
                  {bundle.locations.map((loc) => {
                    const path = getLocationPath(entries, loc.id)
                    return (
                      <span className="scene-loc-crumb" key={loc.id}>
                        <LuMapPin size={12} />
                        {path.map((step, i) => (
                          <span className="scene-loc-crumb-step" key={step.id}>
                            {i > 0 && <span className="scene-loc-sep">›</span>}
                            <button
                              type="button"
                              className="scene-loc-crumb-btn"
                              onClick={() => inspect(step)}
                            >
                              {step.name}
                            </button>
                          </span>
                        ))}
                      </span>
                    )
                  })}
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
                  aria-label="上一幕"
                  disabled={!prevScene}
                  onClick={() => prevScene && selectItem(prevScene.id)}
                >
                  <LuChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  aria-label="下一幕"
                  disabled={!nextScene}
                  onClick={() => nextScene && selectItem(nextScene.id)}
                >
                  <LuChevronRight size={14} />
                </button>
                <button
                  type="button"
                  className={
                    progress.doneScenes.includes(bundle.scene.id)
                      ? 'scene-done-btn active'
                      : 'scene-done-btn'
                  }
                  aria-pressed={progress.doneScenes.includes(bundle.scene.id)}
                  onClick={() => toggleSceneDone(bundle.scene.id)}
                >
                  <LuCheck size={14} />
                  {progress.doneScenes.includes(bundle.scene.id) ? '已完成' : '标记完成'}
                </button>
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

            {bundle.scene.text && renderFormattedBody(bundle.scene.text)}

            {sceneAssets.length > 0 && (
              <div className="scene-section">
                <div className="scene-section-head">
                  <h3>
                    <LuImage size={14} />
                    关联地图与图片
                  </h3>
                  <small>{sceneAssets.length}</small>
                </div>
                <div className="scene-media-grid">
                  {sceneAssets.map((a) => (
                    <button
                      type="button"
                      key={a.id}
                      className="scene-media-card"
                      onClick={() => setLightbox(a)}
                    >
                      <img loading="lazy" src={assetSrc(a)} alt={a.title} />
                      <span>{a.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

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
                {secretOpen && (
                  <div className="scene-disclosure-list">
                    {parseDisclosureRows(bundle.scene.disclosure).map((row, idx) =>
                      row.kind === 'rule' ? (
                        <div className="scene-disclosure-row" key={idx}>
                          <span
                            className={
                              'scene-disclosure-grade' +
                              (row.grade === '直接' ? '' : ' is-check')
                            }
                          >
                            {row.grade}
                          </span>
                          <span className="scene-disclosure-cond">{row.condition}</span>
                          <LuArrowRight size={12} className="scene-disclosure-arrow" aria-hidden="true" />
                          <span className="scene-disclosure-result">{row.result}</span>
                        </div>
                      ) : (
                        <div className="scene-disclosure-raw" key={idx}>
                          {row.raw}
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="scene-section">
              <div className="scene-section-head">
                <h3>
                  <LuClock size={14} />
                  场景事件流
                </h3>
                <div className="scene-stage-actions">
                  <small>相同顺序号表示同时发生</small>
                  <button
                    type="button"
                    aria-expanded={newEventOpen}
                    onClick={() => {
                      const maxOrder = Math.max(
                        0,
                        ...bundle.eventLanes.map((l) => l.order ?? 0)
                      )
                      if (!newEventOpen) setNewEventOrder(String(maxOrder + 1))
                      setNewEventOpen(!newEventOpen)
                    }}
                  >
                    <LuPlus size={13} />
                    新建事件
                  </button>
                </div>
              </div>
              {newEventOpen && (
                <div className="scene-attach-panel" role="region" aria-label="在当前场景新建事件">
                  <div className="scene-event-form-row">
                    <input
                      type="text"
                      aria-label="事件名称"
                      placeholder="事件名称（如：警报拉响）"
                      value={newEventName}
                      onChange={(e) => setNewEventName(e.target.value)}
                    />
                    <input
                      type="number"
                      min={1}
                      aria-label="事件顺序"
                      title="填相同顺序号表示同时发生"
                      placeholder="顺序"
                      value={newEventOrder}
                      onChange={(e) => setNewEventOrder(e.target.value)}
                    />
                    <input
                      type="text"
                      aria-label="触发时机"
                      placeholder="触发时机（可选）"
                      value={newEventWhen}
                      onChange={(e) => setNewEventWhen(e.target.value)}
                    />
                  </div>
                  <textarea
                    rows={2}
                    aria-label="事件描述"
                    placeholder="事件经过、检定或后果（可选）"
                    value={newEventText}
                    onChange={(e) => setNewEventText(e.target.value)}
                  />
                  <div className="review-footer">
                    <button type="button" onClick={() => setNewEventOpen(false)}>
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={!newEventName.trim()}
                      onClick={() => handleCreateEvent(bundle.scene)}
                    >
                      <LuPlus size={13} />
                      添加事件
                    </button>
                  </div>
                </div>
              )}
              {bundle.eventLanes.length > 0 ? (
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
                          {lane.events.map(({ entry: ev, refs }) => {
                            const triggered = progress.triggeredEvents.includes(ev.id)
                            return (
                              <div
                                key={ev.id}
                                className={'scene-event-card' + (triggered ? ' is-triggered' : '')}
                              >
                                <div className="scene-event-top">
                                  <button
                                    type="button"
                                    className="scene-event-open"
                                    onClick={() => inspect(ev)}
                                  >
                                    <strong>{ev.name}</strong>
                                  </button>
                                  <button
                                    type="button"
                                    className={'scene-event-check' + (triggered ? ' active' : '')}
                                    aria-pressed={triggered}
                                    aria-label={
                                      triggered ? `取消${ev.name}已触发` : `标记${ev.name}已触发`
                                    }
                                    onClick={() => toggleEventTriggered(ev.id)}
                                  >
                                    <LuCheck size={12} />
                                    {triggered ? '已触发' : '触发'}
                                  </button>
                                </div>
                                <p onClick={() => inspect(ev)}>
                                  {ev.when ? `${ev.when} · ` : ''}
                                  {ev.text}
                                </p>
                                {refs.length > 0 && (
                                  <small style={{ color: 'var(--gold)' }}>
                                    {refs.map((r) => r.entry.name).join(' · ')}
                                  </small>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                !newEventOpen && (
                  <small style={{ color: 'var(--text-dim)' }}>
                    当前场景还没有事件，点击右上角「新建事件」即可添加
                  </small>
                )
              )}
            </div>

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
                      {group.items.map(({ entry: item, layer, via }) => {
                        const hit =
                          !!q &&
                          (item.name.toLowerCase().includes(q) ||
                            (item.identity ?? '').toLowerCase().includes(q))
                        return (
                          <button
                            type="button"
                            key={item.id}
                            className={'scene-entity-card' + (hit ? ' is-match' : '')}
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
                        )
                      })}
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
                      b.to.kind === '场景' || b.to.kind === '结局'
                        ? selectItem(b.to.id)
                        : inspect(b.to)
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

      {lightbox && (
        <PrepDialog title={lightbox.title} width={960} close={() => setLightbox(null)}>
          <div className="scene-lightbox">
            <img src={assetSrc(lightbox)} alt={lightbox.title} />
          </div>
        </PrepDialog>
      )}
    </div>
  )
}
