import {Clip} from "./SceneResources"
import { useTranslation } from 'react-i18next'
import FieldHelp from '../../components/FieldHelp'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  LuRadio,
  LuRotateCcw,
  LuX,
} from 'react-icons/lu'
import { assetSrc, splitSceneSections, parseDisclosureRows } from './sceneReading'
import PrepDialog from './PrepDialog'
import type { Attachment } from './moduleResources'
import {
  addSceneBranch,
  buildGlobalEventLanes,
  buildSceneBundle,
  buildSceneTree,
  getLocationPath,
  linkEntryToScene,
  removeSceneBranch,
  reorderScenes,
  unlinkEntryFromScene,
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
  resources?: (id:string)=>void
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

export default function SceneDesk({ m, edit, inspect, openEdit, create, onOpenLibrary, resources }: Props) {
  const { t } = useTranslation()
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
  const [sceneGlobalOpen, setSceneGlobalOpen] = useState(false)
  const [endingsOpen, setEndingsOpen] = useState(false)
  const [collapsedLocs, setCollapsedLocs] = useState<string[]>([])
  const [secretOpen, setSecretOpen] = useState(false)
  const [newGlobalOpen, setNewGlobalOpen] = useState(false)
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachQuery, setAttachQuery] = useState('')
  const [quickKind, setQuickKind] = useState(() => '人物')
  const [quickName, setQuickName] = useState('')
  const [branchOpen, setBranchOpen] = useState(false)
  const [branchTarget, setBranchTarget] = useState('')
  const [branchLabel, setBranchLabel] = useState('')
  const [editingOrderKey, setEditingOrderKey] = useState<string | null>(null)
  const [editingOrderValue, setEditingOrderValue] = useState('')
  const [assetAttachOpen, setAssetAttachOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropId, setDropId] = useState<string | null>(null)
  const [lightbox, setLightbox] = useState<Attachment | null>(null)
  const [newEventOpen, setNewEventOpen] = useState(false)
  const [newEventName, setNewEventName] = useState('')
  const [newEventOrder, setNewEventOrder] = useState('1')
  const [newEventWhen, setNewEventWhen] = useState('')
  const [newEventText, setNewEventText] = useState('')
  const [undoState, setUndoState] = useState<{
    label: string
    entries?: Entry[]
    assets?: Attachment[]
  } | null>(null)
  const [progress, setProgress] = useState<RunProgress>(() => loadProgress(m.id))

  useEffect(() => {
    if (!undoState) return
    const timer = window.setTimeout(() => setUndoState(null), 4000)
    return () => window.clearTimeout(timer)
  }, [undoState])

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
    selected !== '__unassigned__' && selected !== '__global__' && !selectedBookend
      ? (tree.scenes.find((s) => s.id === selected) ?? tree.scenes[0])
      : undefined

  const activeKey =
    selected === '__unassigned__'
      ? '__unassigned__'
      : selected === '__global__'
        ? '__global__'
        : selectedBookend
          ? selectedBookend.id
          : (currentScene?.id ?? '')

  const globalLanes = useMemo(
    () => buildGlobalEventLanes(entries, tree.globalEvents),
    [entries, tree.globalEvents]
  )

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
  const entityGridRef = useRef<HTMLDivElement>(null)
  const [entityMasonry, setEntityMasonry] = useState(false)
  useEffect(() => {
    const grid = entityGridRef.current
    const count = bundle?.entityGroups.length ?? 0
    if (!grid || count <= 1) {
      setEntityMasonry(false)
      return
    }
    const update = () => {
      const width = grid.clientWidth
      if (!width) return
      const cols = Math.max(1, Math.floor((width + 12) / (270 + 12)))
      setEntityMasonry(count > cols)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [bundle?.entityGroups.length])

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
  const matchesScene = useCallback(
    (s: Entry, locName = '') => {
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
    },
    [q, entries, tree.sceneAppearances]
  )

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
    [matchesScene, tree.scenes, tree.groups]
  )

  const filteredLocationTree = useMemo(() => {
    if (!q) return tree.locationTree
    function prune(node: SceneLocationNode): SceneLocationNode | null {
      const locHit = node.location?.name.toLowerCase().includes(q) ?? false
      const scenes = locHit
        ? node.scenes
        : node.scenes.filter((s) => matchesScene(s, node.location?.name ?? ''))
      const children = node.children.map((c) => prune(c)).filter((c): c is SceneLocationNode => !!c)
      if (!scenes.length && !children.length) return null
      return { ...node, scenes, children }
    }
    return tree.locationTree.map((n) => prune(n)).filter((n): n is SceneLocationNode => !!n)
  }, [q, tree.locationTree, matchesScene])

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
    setAssetAttachOpen(false)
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

  function handleCreateGlobalEvent() {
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
      global: true,
      secret: true,
    }
    edit({ entries: [...entries, newEv] })
    setNewEventName('')
    setNewEventWhen('')
    setNewEventText('')
    setNewGlobalOpen(false)
  }

  function handleUnsetGlobal(ev: Entry) {
    setUndoState({ label: `已移出暗线「${ev.name}」`, entries })
    edit({
      entries: entries.map((e) => (e.id === ev.id ? { ...e, global: false } : e)),
    })
  }

  function handleAttach(sceneId: string, targetId: string) {
    edit({ entries: linkEntryToScene(entries, sceneId, targetId) })
  }

  function handleAttachAsset(sceneId: string, asset: Attachment) {
    const targetKey = `${asset.kind}:${asset.id}`
    edit({
      assets: (m.assets ?? []).map((a) =>
        `${a.kind}:${a.id}` === targetKey ? { ...a, entryId: sceneId } : a
      ),
    })
  }

  function handleUnlinkAsset(asset: Attachment) {
    const prevAssets = m.assets ?? []
    const targetKey = `${asset.kind}:${asset.id}`
    setUndoState({ label: `已移出图片「${asset.title}」`, assets: prevAssets })
    edit({
      assets: prevAssets.map((a) =>
        `${a.kind}:${a.id}` === targetKey ? { ...a, entryId: undefined } : a
      ),
    })
  }

  function handleUnlinkFromSource(sourceId: string, targetId: string, targetName?: string) {
    setUndoState({ label: targetName ? `已移出「${targetName}」` : '已移出关联', entries })
    edit({ entries: unlinkEntryFromScene(entries, sourceId, targetId) })
  }

  function handleUnlink(sceneId: string, targetId: string, targetName?: string) {
    setUndoState({ label: targetName ? `已移出「${targetName}」` : '已移出关联', entries })
    edit({ entries: unlinkEntryFromScene(entries, sceneId, targetId) })
  }

  function startEditOrder(key: string, current: number | undefined | null) {
    setEditingOrderKey(key)
    setEditingOrderValue(current != null ? String(current) : '')
  }

  function commitOrder(targetIds: string[]) {
    const raw = editingOrderValue.trim()
    setEditingOrderKey(null)
    if (!raw) return
    const nextOrder = Number.parseInt(raw, 10)
    if (!Number.isFinite(nextOrder) || nextOrder < 1) return
    const idSet = new Set(targetIds)
    edit({
      entries: entries.map((e) => (idSet.has(e.id) ? { ...e, order: nextOrder } : e)),
    })
  }

  function handleQuickCreateAndAttach(sceneId: string) {
    const name = quickName.trim()
    if (!name) return
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `entry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const created: Entry = { id, kind: quickKind, name, text: '', secret: true }
    edit({ entries: linkEntryToScene([...entries, created], sceneId, id) })
    setQuickName('')
  }

  function handleAddBranch(sceneId: string) {
    if (!branchTarget) return
    edit({ entries: addSceneBranch(entries, sceneId, branchTarget, branchLabel) })
    setBranchLabel('')
    setBranchTarget('')
    setBranchOpen(false)
  }

  function handleRemoveBranch(sceneId: string, index: number, targetName?: string) {
    setUndoState({ label: targetName ? `已删除分支「${targetName}」` : '已删除分支', entries })
    edit({ entries: removeSceneBranch(entries, sceneId, index) })
  }

  useEffect(() => {
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.defaultPrevented || ev.isComposing) return
      if (ev.key !== '[' && ev.key !== ']') return
      if (
        document.querySelector('[aria-modal="true"]') ||
        (ev.target instanceof Element &&
          ev.target.closest('[role="dialog"], [role="menu"], [contenteditable="true"]'))
      )
        return
      const tag = (ev.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (ev.key === '[' && prevScene) {
        ev.preventDefault()
        selectItem(prevScene.id)
      } else if (ev.key === ']' && nextScene) {
        ev.preventDefault()
        selectItem(nextScene.id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [prevScene, nextScene])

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
              sec.label && /朗读|场景描述/.test(sec.label) ? 'scene-readaloud' : 'scene-copy-block'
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
                <button type="button" className="scene-hit-name" onClick={() => inspect(entry)}>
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

        <div className="scene-rail-group">
          <div className="scene-rail-head">
            <button
              type="button"
              className="scene-rail-fold"
              aria-expanded={introOpen || !!q}
              onClick={() => setIntroOpen(!introOpen)}
            >
              {introOpen || q ? <LuChevronDown size={13} /> : <LuChevronRight size={13} />}
              <LuBookOpen size={12} />
              <span>开场</span>
              {filteredIntro.length > 0 && <small>{filteredIntro.length}</small>}
            </button>
            <button
              type="button"
              className="scene-rail-overview-btn"
              aria-current={overviewEntries.some((e) => e.id === activeKey) ? 'true' : undefined}
              onClick={() =>
                overviewEntries.length > 0 ? selectItem(overviewEntries[0].id) : create('概览')
              }
            >
              概览
            </button>
          </div>
          {(introOpen || !!q) && (
            <>
              {filteredIntro.map((e) => (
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
              {!filteredIntro.length && !q && (
                <button type="button" className="scene-rail-sub-add" onClick={() => create('导入')}>
                  <LuPlus size={12} />
                  新建导入
                </button>
              )}
            </>
          )}
        </div>

        <div className="scene-rail-group">
          <div className="scene-rail-head">
            <button
              type="button"
              className="scene-rail-fold scene-rail-fold-link"
              aria-current={activeKey === '__global__' ? 'true' : undefined}
              onClick={() => selectItem('__global__')}
            >
              <LuChevronRight size={13} />
              <LuRadio size={12} />
              <span>暗线</span>
              {tree.globalEvents.length > 0 && <small>{tree.globalEvents.length}</small>}
            </button>
          </div>
        </div>

        {railMode === 'order' ? (
          <div className="scene-rail-group">
            <div className="scene-rail-loc">
              <span>场景</span>
              <span className="scene-rail-progress">
                {doneCount}/{tree.scenes.length}
              </span>
            </div>
            {filteredScenes.map((s) => renderRailScene(s, !q))}
          </div>
        ) : (
          filteredLocationTree.map((node) => renderLocationNode(node, 0))
        )}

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
              {filteredEndings.length > 0 && <small>{filteredEndings.length}</small>}
            </button>
          </div>
          {(endingsOpen || !!q) && (
            <>
              {filteredEndings.map((e) => (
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
              {!filteredEndings.length && !q && (
                <button type="button" className="scene-rail-sub-add" onClick={() => create('结局')}>
                  <LuPlus size={12} />
                  新建结局
                </button>
              )}
            </>
          )}
        </div>

        {!filteredIntro.length &&
          !tree.globalEvents.some((e) => !q || e.name.toLowerCase().includes(q)) &&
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

      <section className="scene-desk-main">
        {activeKey === '__global__' ? (
          <section className="scene-stage" key="__global__">
            <div className="scene-stage-head">
              <div className="scene-stage-title">
                <h2>后台暗线 · 全局事件</h2>
                <small style={{ color: 'var(--text-dim)' }}>
                  贯穿整个模组的幕后事件与时间轴，只需维护一份，无需复制到各个场景
                </small>
              </div>
              <div className="scene-stage-actions">
                <button
                  type="button"
                  aria-expanded={newGlobalOpen}
                  onClick={() => {
                    const maxOrder = Math.max(0, ...globalLanes.map((l) => l.order ?? 0))
                    if (!newGlobalOpen) setNewEventOrder(String(maxOrder + 1))
                    setNewGlobalOpen(!newGlobalOpen)
                  }}
                >
                  <LuPlus size={13} />
                  新建暗线
                </button>
              </div>
            </div>
            {newGlobalOpen && (
              <div className="scene-attach-panel" role="region" aria-label="新建全局暗线事件">
                <div className="scene-event-form-row">
                  <input
                    type="text"
                    aria-label="暗线名称"
                    placeholder="暗线名称（如：底密尔夺瓶行动）"
                    value={newEventName}
                    onChange={(e) => setNewEventName(e.target.value)}
                  />
                  <div className="scene-order-field">
                    <input
                      type="number"
                      min={1}
                      aria-label={t('tableRecovery.plotOrder')}
                      placeholder={t('tableRecovery.order')}
                      value={newEventOrder}
                      onChange={(e) => setNewEventOrder(e.target.value)}
                    />
                    <FieldHelp
                      label={t('tableRecovery.plotOrder')}
                      text={t('tableRecovery.simultaneous')}
                    />
                  </div>
                  <input
                    type="text"
                    aria-label="触发时机"
                    placeholder="触发条件/时间（可选）"
                    value={newEventWhen}
                    onChange={(e) => setNewEventWhen(e.target.value)}
                  />
                </div>
                <textarea
                  rows={2}
                  aria-label="暗线描述"
                  placeholder="幕后经过、推进条件或影响（可选）"
                  value={newEventText}
                  onChange={(e) => setNewEventText(e.target.value)}
                />
                <div className="review-footer">
                  <button type="button" onClick={() => setNewGlobalOpen(false)}>
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!newEventName.trim()}
                    onClick={handleCreateGlobalEvent}
                  >
                    <LuPlus size={13} />
                    添加暗线
                  </button>
                </div>
              </div>
            )}
            {globalLanes.length > 0 ? (
              <div className="scene-timeline">
                {globalLanes.map((lane) => {
                  const parallel = lane.events.length > 1
                  const laneKey = `global-lane:${String(lane.order ?? 'none')}`
                  const laneIds = lane.events.map((item) => item.entry.id)
                  return (
                    <div className="scene-lane" key={laneKey}>
                      {editingOrderKey === laneKey ? (
                        <input
                          type="number"
                          min={1}
                          autoFocus
                          className="scene-lane-badge-input"
                          aria-label="输入暗线顺序号"
                          value={editingOrderValue}
                          onChange={(e) => setEditingOrderValue(e.target.value)}
                          onBlur={() => commitOrder(laneIds)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              commitOrder(laneIds)
                            } else if (e.key === 'Escape') {
                              setEditingOrderKey(null)
                            }
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className={'scene-lane-badge' + (parallel ? ' parallel' : '')}
                          title="点击输入顺序号（输入相同数字会并入同一行同时发生）"
                          onClick={() => startEditOrder(laneKey, lane.order)}
                        >
                          {lane.order != null ? `#${lane.order}` : '待排序'}
                          {parallel ? ' · 同时' : ''}
                        </button>
                      )}
                      <div className="scene-lane-cards">
                        {lane.events.map(({ entry: ev, refs }) => {
                          const triggered = progress.triggeredEvents.includes(ev.id)
                          const evOrderKey = `global-ev:${ev.id}`
                          return (
                            <div
                              key={ev.id}
                              className={'scene-event-card' + (triggered ? ' is-triggered' : '')}
                            >
                              <div className="scene-event-top">
                                {parallel &&
                                  (editingOrderKey === evOrderKey ? (
                                    <input
                                      type="number"
                                      min={1}
                                      autoFocus
                                      className="scene-event-order-input"
                                      aria-label={`修改${ev.name}顺序号`}
                                      value={editingOrderValue}
                                      onChange={(e) => setEditingOrderValue(e.target.value)}
                                      onBlur={() => commitOrder([ev.id])}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault()
                                          commitOrder([ev.id])
                                        } else if (e.key === 'Escape') {
                                          setEditingOrderKey(null)
                                        }
                                      }}
                                    />
                                  ) : (
                                    <button
                                      type="button"
                                      className="scene-event-order-pill"
                                      title="点击单独修改此暗线顺序号"
                                      onClick={() => startEditOrder(evOrderKey, ev.order)}
                                    >
                                      {ev.order != null ? `#${ev.order}` : '#'}
                                    </button>
                                  ))}
                                <button
                                  type="button"
                                  className="scene-event-open"
                                  onClick={() => inspect(ev)}
                                >
                                  <strong>{ev.name} <Clip id={ev.id}/></strong>
                                </button>
                                <button
                                  type="button"
                                  className={'scene-event-check' + (triggered ? ' active' : '')}
                                  aria-pressed={triggered}
                                  onClick={() => toggleEventTriggered(ev.id)}
                                >
                                  <LuCheck size={12} />
                                  {triggered ? '已触发' : '触发'}
                                </button>
                              </div>
                              <button
                                type="button"
                                className="scene-hover-remove scene-floating-x"
                                aria-label={`取消全局暗线${ev.name}`}
                                title="取消「全局暗线」标记（不删除条目）"
                                onClick={() => handleUnsetGlobal(ev)}
                              >
                                <LuX size={12} />
                              </button>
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
              !newGlobalOpen && (
                <div className="scene-empty">
                  <LuRadio size={24} />
                  <strong>还没有全局暗线</strong>
                  <span>点击「新建暗线」，或在资料库任意「事件」条目里勾选「全局暗线」</span>
                </div>
              )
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
                <div className="scene-entity-card scene-unassigned-card" key={e.id}>
                  <button
                    type="button"
                    className="scene-unassigned-open"
                    onClick={() => inspect(e)}
                  >
                    <div className="scene-entity-card-top">
                      <strong>{e.name} <Clip id={e.id}/></strong>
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
                        <button
                          type="button"
                          className="scene-hover-remove scene-crumb-remove scene-floating-x"
                          aria-label={`移出地点${loc.name}`}
                          title={`从当前场景移出「${loc.name}」`}
                          onClick={() => handleUnlink(bundle.scene.id, loc.id, loc.name)}
                        >
                          <LuX size={11} />
                        </button>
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
                {resources&&<button type="button" onClick={()=>resources(bundle.scene.id)}><LuLayers/>本幕资源</button>}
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
                <div className="scene-quick-create">
                  <select
                    aria-label="新建条目类型"
                    value={quickKind}
                    onChange={(e) => setQuickKind(e.target.value)}
                  >
                    {(m.system === 'dnd'
                      ? ['人物', '怪物', '地点', '宝藏与物品', '传闻与线索', '规则', '任务', '遭遇']
                      : ['人物', '怪物', '地点', '物品', '线索', '规则', '组织', '遭遇']
                    ).map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    aria-label="新建并关联条目名称"
                    placeholder="或直接新建并关联到此场景…"
                    value={quickName}
                    onChange={(e) => setQuickName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && quickName.trim()) {
                        e.preventDefault()
                        handleQuickCreateAndAttach(bundle.scene.id)
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={!quickName.trim()}
                    onClick={() => handleQuickCreateAndAttach(bundle.scene.id)}
                  >
                    <LuPlus size={13} />
                    新建并关联
                  </button>
                </div>
              </div>
            )}

            {bundle.scene.text && renderFormattedBody(bundle.scene.text)}

            {(sceneAssets.length > 0 || (m.assets?.length ?? 0) > 0) && (
              <div className="scene-section">
                <div className="scene-section-head">
                  <h3>
                    <LuImage size={14} />
                    关联地图与图片
                    {sceneAssets.length > 0 && <small>{sceneAssets.length}</small>}
                  </h3>
                  {(m.assets?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      className="scene-inline-add-btn"
                      aria-expanded={assetAttachOpen}
                      onClick={() => setAssetAttachOpen(!assetAttachOpen)}
                    >
                      <LuPlus size={13} />
                      关联图片
                    </button>
                  )}
                </div>
                {assetAttachOpen &&
                  (() => {
                    const linkedKeys = new Set(sceneAssets.map((a) => `${a.kind}:${a.id}`))
                    const candidates = (m.assets ?? []).filter(
                      (a) => !linkedKeys.has(`${a.kind}:${a.id}`)
                    )
                    return (
                      <div
                        className="scene-attach-panel"
                        role="region"
                        aria-label="选择要关联到当前场景的图片"
                      >
                        {candidates.length > 0 ? (
                          <div className="scene-asset-picker-grid">
                            {candidates.map((a) => (
                              <button
                                type="button"
                                key={`${a.kind}:${a.id}`}
                                className="scene-asset-pick-btn"
                                onClick={() => handleAttachAsset(bundle.scene.id, a)}
                              >
                                <img loading="lazy" src={assetSrc(a)} alt={a.title} />
                                <span>
                                  <strong>{a.title}</strong>
                                  <small>
                                    {a.category || (a.kind === 'map' ? '地图' : '图片')}
                                  </small>
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <small style={{ color: 'var(--text-dim)' }}>
                            模组里的图片都已关联到当前场景
                          </small>
                        )}
                      </div>
                    )
                  })()}
                {sceneAssets.length > 0 && (
                  <div className="scene-media-grid">
                    {sceneAssets.map((a) => (
                      <div className="scene-media-wrap" key={`${a.kind}:${a.id}`}>
                        <button
                          type="button"
                          className="scene-media-card"
                          onClick={() => setLightbox(a)}
                        >
                          <img loading="lazy" src={assetSrc(a)} alt={a.title} />
                          <span>{a.title}</span>
                        </button>
                        <button
                          type="button"
                          className="scene-hover-remove scene-floating-x"
                          aria-label={`取消关联${a.title}`}
                          title="取消与当前场景的关联（不删除图片）"
                          onClick={() => handleUnlinkAsset(a)}
                        >
                          <LuX size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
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
                              'scene-disclosure-grade' + (row.grade === '直接' ? '' : ' is-check')
                            }
                          >
                            {row.grade}
                          </span>
                          <span className="scene-disclosure-cond">{row.condition}</span>
                          <LuArrowRight
                            size={12}
                            className="scene-disclosure-arrow"
                            aria-hidden="true"
                          />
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

            {tree.globalEvents.length > 0 && (
              <div className="scene-secret-box scene-global-bar">
                <div className="scene-global-bar-head">
                  <button
                    type="button"
                    className="scene-secret-toggle"
                    aria-expanded={sceneGlobalOpen}
                    onClick={() => setSceneGlobalOpen(!sceneGlobalOpen)}
                  >
                    <LuRadio size={13} />
                    {sceneGlobalOpen ? <LuChevronDown size={14} /> : <LuChevronRight size={14} />}
                    <span>后台暗线</span>
                    <small className="scene-global-count">
                      {
                        tree.globalEvents.filter((e) => progress.triggeredEvents.includes(e.id))
                          .length
                      }
                      /{tree.globalEvents.length}
                    </small>
                  </button>
                  <button
                    type="button"
                    className="scene-global-jump"
                    onClick={() => selectItem('__global__')}
                  >
                    时间轴
                    <LuArrowRight size={12} />
                  </button>
                </div>
                {sceneGlobalOpen && (
                  <div className="scene-disclosure-list">
                    {tree.globalEvents.map((ev) => {
                      const triggered = progress.triggeredEvents.includes(ev.id)
                      return (
                        <div
                          className={'scene-global-row' + (triggered ? ' is-triggered' : '')}
                          key={ev.id}
                        >
                          <span className="scene-global-order">
                            {ev.order != null ? `#${ev.order}` : '—'}
                          </span>
                          <button
                            type="button"
                            className="scene-global-row-open"
                            onClick={() => inspect(ev)}
                          >
                            <strong>{ev.name} <Clip id={ev.id}/></strong>
                            {ev.when && <small>{ev.when}</small>}
                          </button>
                          <button
                            type="button"
                            className={'scene-event-check' + (triggered ? ' active' : '')}
                            aria-pressed={triggered}
                            onClick={() => toggleEventTriggered(ev.id)}
                          >
                            <LuCheck size={12} />
                            {triggered ? '已触发' : '触发'}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="scene-section">
              <div className="scene-section-head">
                <h3>
                  <LuClock size={14} />
                  {t('tableRecovery.events')}
                </h3>
                <div className="scene-stage-actions">
                  <button
                    type="button"
                    aria-expanded={newEventOpen}
                    onClick={() => {
                      const maxOrder = Math.max(0, ...bundle.eventLanes.map((l) => l.order ?? 0))
                      if (!newEventOpen) setNewEventOrder(String(maxOrder + 1))
                      setNewEventOpen(!newEventOpen)
                    }}
                  >
                    <LuPlus size={13} />
                    {t('tableRecovery.addEvent')}
                  </button>
                </div>
              </div>
              {newEventOpen && (
                <div
                  className="scene-attach-panel"
                  role="region"
                  aria-label={t('tableRecovery.eventRegion')}
                >
                  <div className="scene-event-form-row">
                    <input
                      type="text"
                      aria-label="事件名称"
                      placeholder="事件名称（如：警报拉响）"
                      value={newEventName}
                      onChange={(e) => setNewEventName(e.target.value)}
                    />
                    <div className="scene-order-field">
                      <input
                        type="number"
                        min={1}
                        aria-label={t('tableRecovery.eventOrder')}
                        placeholder={t('tableRecovery.order')}
                        value={newEventOrder}
                        onChange={(e) => setNewEventOrder(e.target.value)}
                      />
                      <FieldHelp
                        label={t('tableRecovery.eventOrder')}
                        text={t('tableRecovery.simultaneous')}
                      />
                    </div>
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
                    const laneKey = `lane:${String(lane.order ?? 'none')}`
                    const laneIds = lane.events.map((item) => item.entry.id)
                    return (
                      <div className="scene-lane" key={String(lane.order ?? 'none')}>
                        {editingOrderKey === laneKey ? (
                          <input
                            type="number"
                            min={1}
                            autoFocus
                            className="scene-lane-badge-input"
                            aria-label="输入事件顺序号"
                            value={editingOrderValue}
                            onChange={(e) => setEditingOrderValue(e.target.value)}
                            onBlur={() => commitOrder(laneIds)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                commitOrder(laneIds)
                              } else if (e.key === 'Escape') {
                                setEditingOrderKey(null)
                              }
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            className={'scene-lane-badge' + (parallel ? ' parallel' : '')}
                            title="点击输入顺序号（输入相同数字会并入同一行同时发生）"
                            onClick={() => startEditOrder(laneKey, lane.order)}
                          >
                            {lane.order != null ? `#${lane.order}` : '待排序'}
                            {parallel ? ' · 同时' : ''}
                          </button>
                        )}
                        <div className="scene-lane-cards">
                          {lane.events.map(({ entry: ev, refs }) => {
                            const triggered = progress.triggeredEvents.includes(ev.id)
                            const evOrderKey = `ev:${ev.id}`
                            return (
                              <div
                                key={ev.id}
                                className={'scene-event-card' + (triggered ? ' is-triggered' : '')}
                              >
                                <div className="scene-event-top">
                                  {parallel &&
                                    (editingOrderKey === evOrderKey ? (
                                      <input
                                        type="number"
                                        min={1}
                                        autoFocus
                                        className="scene-event-order-input"
                                        aria-label={`修改${ev.name}顺序号`}
                                        value={editingOrderValue}
                                        onChange={(e) => setEditingOrderValue(e.target.value)}
                                        onBlur={() => commitOrder([ev.id])}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault()
                                            commitOrder([ev.id])
                                          } else if (e.key === 'Escape') {
                                            setEditingOrderKey(null)
                                          }
                                        }}
                                      />
                                    ) : (
                                      <button
                                        type="button"
                                        className="scene-event-order-pill"
                                        title="点击单独修改此事件顺序号（拆开或换到其他行）"
                                        onClick={() => startEditOrder(evOrderKey, ev.order)}
                                      >
                                        {ev.order != null ? `#${ev.order}` : '#'}
                                      </button>
                                    ))}
                                  <button
                                    type="button"
                                    className="scene-event-open"
                                    onClick={() => inspect(ev)}
                                  >
                                    <strong>{ev.name} <Clip id={ev.id}/></strong>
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
                                <button
                                  type="button"
                                  className="scene-hover-remove scene-floating-x"
                                  aria-label={`移出事件${ev.name}`}
                                  title="从当前场景移出（不删除条目）"
                                  onClick={() => handleUnlink(bundle.scene.id, ev.id, ev.name)}
                                >
                                  <LuX size={12} />
                                </button>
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
                    {t('tableRecovery.emptyEvent')}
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
                <div
                  className={entityMasonry ? 'scene-entity-grid is-masonry' : 'scene-entity-grid'}
                  ref={entityGridRef}
                >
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
                        const viaEntry =
                          layer !== 'scene' && via
                            ? entries.find(
                                (e) =>
                                  e.name === via &&
                                  (layer === 'event' ? e.kind === '事件' : e.kind === '地点')
                              )
                            : undefined
                        const removeSourceId = viaEntry?.id ?? bundle.scene.id
                        const removeTitle =
                          viaEntry && layer !== 'scene'
                            ? `从「${viaEntry.name}」移出（不删除条目）`
                            : '从当前场景移出（不删除条目）'
                        return (
                          <div
                            key={item.id}
                            className={
                              'scene-entity-card scene-entity-wrap' + (hit ? ' is-match' : '')
                            }
                          >
                            <button
                              type="button"
                              className="scene-unassigned-open"
                              onClick={() => inspect(item)}
                            >
                              <div className="scene-entity-card-top">
                                <strong>{item.name} <Clip id={item.id}/></strong>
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
                            <button
                              type="button"
                              className="scene-hover-remove scene-floating-x"
                              aria-label={`移出${item.name}`}
                              title={removeTitle}
                              onClick={() =>
                                handleUnlinkFromSource(removeSourceId, item.id, item.name)
                              }
                            >
                              <LuX size={12} />
                            </button>
                          </div>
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

            <div className="scene-branches" aria-label="下一幕与分支跳转">
              {bundle.branches.map((b, i) => (
                <span className="scene-branch-chip" key={`${b.to.id}-${i}`}>
                  <button
                    type="button"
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
                  <button
                    type="button"
                    className="scene-hover-remove scene-floating-x"
                    aria-label={`删除分支${b.to.name}`}
                    title="移除分支"
                    onClick={() => handleRemoveBranch(bundle.scene.id, i, b.to.name)}
                  >
                    <LuX size={11} />
                  </button>
                </span>
              ))}
              <button
                type="button"
                className="scene-branch-add"
                aria-expanded={branchOpen}
                onClick={() => setBranchOpen(!branchOpen)}
              >
                <LuPlus size={13} />
                分支
              </button>
            </div>
            {branchOpen && (
              <div className="scene-attach-panel" role="region" aria-label="添加分支跳转">
                <div className="scene-branch-form">
                  <select
                    aria-label="分支目标"
                    value={branchTarget}
                    onChange={(e) => setBranchTarget(e.target.value)}
                  >
                    <option value="">选择目标场景或结局…</option>
                    {[...tree.scenes, ...endingEntries]
                      .filter((t) => t.id !== bundle.scene.id)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.kind} · {t.name}
                        </option>
                      ))}
                  </select>
                  <input
                    type="text"
                    aria-label="分支条件"
                    placeholder="触发条件（如：追踪脚印）"
                    value={branchLabel}
                    onChange={(e) => setBranchLabel(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={!branchTarget}
                    onClick={() => handleAddBranch(bundle.scene.id)}
                  >
                    添加
                  </button>
                </div>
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
      </section>

      {lightbox && (
        <PrepDialog title={lightbox.title} width={960} close={() => setLightbox(null)}>
          <div className="scene-lightbox">
            <img src={assetSrc(lightbox)} alt={lightbox.title} />
          </div>
        </PrepDialog>
      )}

      {undoState && (
        <div className="scene-undo-toast" role="status" aria-live="polite">
          <span>{undoState.label}</span>
          <button
            type="button"
            onClick={() => {
              const patch: Partial<Module> = {}
              if (undoState.entries) patch.entries = undoState.entries
              if (undoState.assets) patch.assets = undoState.assets
              edit(patch)
              setUndoState(null)
            }}
          >
            撤销
          </button>
        </div>
      )}
    </div>
  )
}
