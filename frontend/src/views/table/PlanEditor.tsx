import { shiftUnits, enclosed } from './deploymentGeometry'
import { useDocumentHistory } from '../../components/maps/vtt/useVttDocument'
import { useRef } from 'react'
import { LuUndo2, LuRedo2, LuCopy, LuScan, LuEye, LuLayers, LuChevronRight } from 'react-icons/lu'
import { createPortal } from 'react-dom'
import { SceneSurface } from './SceneSurface'
import { useContext } from 'react'
import { useEffect, useState } from 'react'
import useConfirmation from '../../hooks/useConfirmation'
import { LuPlus, LuSave, LuTrash2, LuX, LuEyeOff } from 'react-icons/lu'
import BattleSettings from './BattleSettings'
import DeploymentGuide from './DeploymentGuide'
import PrepDialog from './PrepDialog'
import { requestId } from './tableDraft'
import { assetSrc } from './sceneReading'
import ResourcePicker, { resourceThumb } from './ResourcePicker'
import { combine, keyOf, labels } from './moduleResources'
import {
  types,
  panels,
  modes,
  sides,
  planIndex,
  savePlan,
  type ScenePlan,
  type Deployment,
} from './scenePlans'
import type { Module } from './store'
import type { PropPanel } from './tableProps'
import './scenePlans.css'

export function newPlan(kind: ScenePlan['kind'], entry?: string, map?: string): ScenePlan {
  return {
    id: requestId(),
    kind,
    name: '',
    entries: entry ? [entry] : [],
    media: map ? [map] : [],
    related: [],
    trigger: '',
    panel: kind === 'panel' ? { schema: 1, kind: 'lock', mode: 'dialog', text: '' } : undefined,
  }
}

function Tags({
  label,
  items,
  value,
  change,
}: {
  label: string
  items: Map<string, string>
  value: string[]
  change: (items: string[]) => void
}) {
  return (
    <div className="kit-tags">
      <select aria-label={label} value="" onChange={(e) => change([...value, e.target.value])}>
        <option value="" disabled>
          {label}
        </option>
        {[...items]
          .filter(([id]) => !value.includes(id))
          .map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
      </select>
      {value.map((id) => (
        <button
          key={id}
          type="button"
          className="scene-chip"
          onClick={() => change(value.filter((k) => k !== id))}
          aria-label={'移除关联 ' + (items.get(id) ?? id)}
        >
          {items.get(id) ?? '已缺失 · ' + id.slice(0, 8)}
          <LuX />
        </button>
      ))}
    </div>
  )
}

export function DeletePlan({
  m,
  plan,
  edit,
  label,
  done,
}: {
  m: Module
  plan: ScenePlan
  edit: (patch: Partial<Module>) => void
  label?: string
  done?: () => void
}) {
  const { ask, dialog } = useConfirmation(m)
  const action = plan.kind === 'battle' ? '删除遭遇' : '删除方案'
  return (
    <>
      <button
        type="button"
        className="kit-delete"
        aria-label={action + ' ' + plan.name}
        title={action + ' · 保留素材和存档'}
        onClick={() =>
          ask({
            title: action,
            message:
              '将删除「' +
              plan.name +
              '」' +
              (plan.units?.length ? '及其棋子部署' : '') +
              '，并解除与条目和其他方案的关联。原条目、素材、地图原图和跑团存档都会保留。',
            confirmLabel: action,
            onConfirm: () => {
              edit(savePlan(m, plan, true))
              done?.()
            },
          })
        }
      >
        <LuTrash2 />
        {label}
      </button>
      {dialog}
    </>
  )
}

function BoardImage({ src, title }: { src: string; title: string }) {
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  function retry() {
    setStatus('loading')
    setAttempt((n) => n + 1)
  }
  useEffect(() => {
    if (status !== 'failed') return
    const timer = attempt < 2 ? window.setTimeout(retry, attempt ? 3000 : 1000) : undefined
    window.addEventListener('online', retry)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('online', retry)
    }
  }, [attempt, status])
  return (
    <>
      <img
        key={attempt}
        hidden={status !== 'ready'}
        src={attempt ? src + (src.includes('?') ? '&' : '?') + 'retry=' + attempt : src}
        alt={title}
        onLoad={() => setStatus('ready')}
        onError={() => setStatus('failed')}
      />
      {status !== 'ready' && (
        <div className="kit-grid kit-board-status" role="status">
          {status === 'loading' ? (
            '正在加载底图…'
          ) : (
            <>
              <span>{attempt < 2 ? '底图加载失败，即将重试' : '底图加载失败'}</span>
              <button type="button" onClick={retry}>
                重新加载
              </button>
            </>
          )}
        </div>
      )}
    </>
  )
}

export function DeploymentMap({
  m,
  p,
  selected,
  move,
  guide,
  group,
  groupSelect,
  overlay,
  select,
}: {
  m: Module
  p: ScenePlan
  selected?: number
  group?: number[]
  groupSelect?: (indexes: number[]) => void
  overlay?: boolean
  guide?: boolean
  move?: (x: number, y: number, index?: number) => void
  select?: (i: number) => void
}) {
  const { entries, media } = planIndex(m)
  const map = p.media.map((k) => media.get(k)).find((a) => a?.kind === 'map')
  const [box, setBox] = useState<{ a: number[]; b: number[] }>()
  const [ghost, preview] = useState<Deployment[]>()
  const suppress = useRef(false)
  const drag = useRef<{ x: number; y: number; index: number } | null>(null)
  function percent(e: React.PointerEvent<HTMLElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    return [((e.clientX - r.left) * 100) / r.width, ((e.clientY - r.top) * 100) / r.height]
  }
  const src = map && assetSrc(map)
  return (
    <div className="kit-board">
      {overlay ? null : src ? (
        <BoardImage key={src} src={src} title={map.title} />
      ) : (
        <div className="kit-grid">
          {p.media.some((k) => k.startsWith('map:'))
            ? '底图关联失效，请重新选择部署底图'
            : '示意网格'}
        </div>
      )}
      {guide && map && <DeploymentGuide key={map.id} id={map.id} />}
      {move && (
        <button
          type="button"
          className="kit-surface"
          onPointerDown={(e) => {
            if (!groupSelect || !e.isPrimary || e.button !== 0) return
            suppress.current = false
            const a = percent(e)
            setBox({ a, b: a })
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (box && e.currentTarget.hasPointerCapture(e.pointerId))
              setBox({ ...box, b: percent(e) })
          }}
          onPointerCancel={() => setBox(undefined)}
          onPointerUp={(e) => {
            if (!box || !e.isPrimary) return
            const b = percent(e)
            const r = e.currentTarget.getBoundingClientRect()
            if (Math.hypot((b[0] - box.a[0]) * r.width, (b[1] - box.a[1]) * r.height) > 450) {
              suppress.current = true
              const indexes = enclosed(p.units ?? [], box.a, b)
              if (indexes.length) groupSelect?.(indexes)
            }
            setBox(undefined)
          }}
          aria-label="点选位置放置棋子，方向键微调"
          onKeyDown={(ev) => {
            const u = p.units?.[selected ?? -1]
            if (!u || !ev.key.startsWith('Arrow')) return
            ev.preventDefault()
            move(
              u.x + Number(ev.key === 'ArrowRight') - Number(ev.key === 'ArrowLeft'),
              u.y + Number(ev.key === 'ArrowDown') - Number(ev.key === 'ArrowUp')
            )
          }}
          onClick={(ev) => {
            if (!ev.detail || suppress.current) return
            const box = ev.currentTarget.getBoundingClientRect()
            move(
              ((ev.clientX - box.left) * 100) / box.width,
              ((ev.clientY - box.top) * 100) / box.height
            )
          }}
        />
      )}
      {box && (
        <span
          className="scene-marquee"
          style={{
            left: Math.min(box.a[0], box.b[0]) + '%',
            top: Math.min(box.a[1], box.b[1]) + '%',
            width: Math.abs(box.a[0] - box.b[0]) + '%',
            height: Math.abs(box.a[1] - box.b[1]) + '%',
          }}
        />
      )}
      {(ghost ?? p.units)?.map((u, i) => {
        const token = media.get(u.token ?? '')
        const name = entries.get(u.entry ?? '')?.name || token?.title || u.side
        return (
          <button
            type="button"
            key={i}
            title={name}
            aria-label={name + ' ' + (i + 1) + (u.hidden ? ' 隐藏' : '')}
            disabled={!select}
            aria-pressed={group?.includes(i) ?? selected === i}
            className="kit-marker"
            data-side={u.side}
            style={{
              left: 'clamp(16px,' + u.x + '%,100% - 16px)',
              top: 'clamp(16px,' + u.y + '%,100% - 16px)',
              touchAction: 'none',
            }}
            onPointerDown={(ev) => {
              if (!move || ev.button !== 0 || !ev.isPrimary) return
              if (ev.shiftKey && groupSelect && group) {
                groupSelect(
                  group.includes(i) && group.length > 1
                    ? group.filter((n) => n !== i)
                    : [i, ...group.filter((n) => n !== i)]
                )
                return
              }
              if (!group?.includes(i)) select?.(i)
              drag.current = { x: ev.clientX, y: ev.clientY, index: i }
              ev.currentTarget.setPointerCapture(ev.pointerId)
            }}
            onPointerMove={(ev) => {
              if (!drag.current || !ev.currentTarget.hasPointerCapture(ev.pointerId)) return
              const rect = ev.currentTarget.parentElement!.getBoundingClientRect()
              preview(
                shiftUnits(
                  p.units ?? [],
                  group?.includes(i) ? group : [i],
                  ((ev.clientX - drag.current.x) * 100) / rect.width,
                  ((ev.clientY - drag.current.y) * 100) / rect.height
                )
              )
            }}
            onPointerUp={(ev) => {
              if (drag.current?.index !== i || !ev.isPrimary) return
              if (ghost) move?.(ghost[i].x, ghost[i].y, i)
              preview(undefined)
              drag.current = null
            }}
            onPointerCancel={() => {
              preview(undefined)
              drag.current = null
            }}
            onKeyDown={(ev) => {
              if (!move || !ev.key.startsWith('Arrow')) return
              ev.preventDefault()
              if (!group?.includes(i)) select?.(i)
              move(
                u.x + Number(ev.key === 'ArrowRight') - Number(ev.key === 'ArrowLeft'),
                u.y + Number(ev.key === 'ArrowDown') - Number(ev.key === 'ArrowUp'),
                i
              )
            }}
            onClick={(e) => {
              if (!e.detail) select?.(i)
            }}
          >
            {i + 1}
            {token && (
              <img
                key={token.id}
                draggable={false}
                src={resourceThumb(token)}
                alt=""
                onError={(e) => (e.currentTarget.hidden = true)}
              />
            )}
            {u.hidden && <LuEyeOff />}
          </button>
        )
      })}
    </div>
  )
}

export default function PlanEditor({
  m: original,
  initial,
  edit,
  close,
  preview,
  embedded,
}: {
  m: Module
  initial: ScenePlan
  edit: (patch: Partial<Module>) => void
  close: () => void
  embedded?: (dirty: boolean) => void
  preview?: (p: ScenePlan) => void
}) {
  const { doc: p, update, undo, redo, depths } = useDocumentHistory(initial, (v: ScenePlan) => v)
  const set = (next: ScenePlan) => update(() => next)
  const [guide, showGuide] = useState(false)
  const [zoom, magnify] = useState(false)
  const [picking, pick] = useState(false)
  const [resources, stage] = useState(original.resources)
  const m = { ...original, resources }
  const [indexes, selectMany] = useState([0])
  const select = (i: number) => selectMany([i])
  const [multiple, multi] = useState(false)
  const [channels, tune] = useState(
    Object.entries(p.panel?.channels ?? {})
      .map(([f, v]) => f + '|' + v)
      .join('\n')
  )
  const { entries, media, plans, byId } = planIndex(m)
  const patch = (v: Partial<ScenePlan>) => set({ ...p, ...v })
  const panel = p.panel
  const panelPatch = (v: Partial<PropPanel>) => patch({ panel: { ...panel!, ...v } })
  const units = p.units ?? []
  const validIndexes = indexes.filter((i) => !!units[i])
  const group = validIndexes.length ? validIndexes : [0]
  const selected = group[0]
  const u = units[selected]
  const change = (value: Partial<Deployment>) =>
    patch({ units: units.map((item, i) => (i === selected ? { ...item, ...value } : item)) })
  function history(back: boolean) {
    if (back) undo()
    else redo()
    select(0)
  }
  function removeSelected() {
    patch({ units: units.filter((_, i) => !group.includes(i)) })
    select(0)
  }
  function duplicate() {
    const copies = group.map((i) => units[i])
    selectMany(copies.map((_, i) => units.length + i))
    patch({
      units: [
        ...units,
        ...shiftUnits(
          copies,
          copies.map((_, i) => i),
          copies.some((u) => u.x > 95) ? -4 : 4,
          copies.some((u) => u.y > 95) ? -4 : 4
        ),
      ],
    })
  }
  const named = { ...p, name: p.name.trim() }
  const badChannels =
    panel?.kind === 'radio' &&
    channels.trim() &&
    channels
      .trim()
      .split('\n')
      .some((line) => !/^\d{2,3}\.\d\|.+/.test(line))
  if (panel?.kind === 'radio')
    named.panel = {
      ...panel,
      channels: Object.fromEntries(
        channels
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => [line.split('|')[0], line.slice(line.indexOf('|') + 1)])
      ),
    }
  const valid =
    (!p.ready || !!p.trigger.trim()) &&
    !!named.name &&
    !badChannels &&
    (!panel || !!panel.text.trim())
  const maps = [...media].filter(([, a]) => a.kind === 'map')
  const mapKey = p.media.find((k) => media.get(k)?.kind === 'map')
  if (!p.ready || p.publicMap !== mapKey || !['battle', 'explore'].includes(p.kind))
    delete named.publicMap
  if (named.grid?.source !== mapKey) delete named.grid
  const terrain = p.kind === 'battle' || p.kind === 'explore'
  useEffect(() => {
    embedded?.(p !== initial || resources !== original.resources)
  }, [embedded, p, initial, resources, original.resources])
  const scene = useContext(SceneSurface)
  const surface = scene && mapKey === 'map:' + scene.source ? scene : null
  const board = (
    <DeploymentMap
      overlay={!!surface}
      m={m}
      p={p}
      guide={!surface && guide && !!mapKey && !mapKey.startsWith('map:draft-')}
      group={group}
      groupSelect={selectMany}
      select={select}
      selected={selected}
      move={
        u
          ? (x, y, index = selected) =>
              patch({
                units: shiftUnits(
                  units,
                  group.includes(index) ? group : [index],
                  x - units[index].x,
                  y - units[index].y
                ),
              })
          : undefined
      }
    />
  )
  const settings = (
    <>
      <div className="kit-fields">
        <label>
          {terrain ? '方案名称' : '名称'}
          <input
            required
            maxLength={200}
            value={p.name}
            onChange={(ev) => patch({ name: ev.target.value })}
          />
        </label>
        <label>
          触发条件
          <input
            maxLength={500}
            required={p.ready}
            placeholder={p.ready ? '必填，如何时展开信件' : '如：玩家展开信件'}
            value={p.trigger}
            onChange={(ev) => patch({ trigger: ev.target.value })}
          />
        </label>
      </div>
      {terrain && (
        <div className="kit-fields">
          <label>
            部署底图
            <select
              value={mapKey ?? ''}
              onChange={(ev) =>
                patch({
                  grid: undefined,
                  media: [ev.target.value, ...p.media.filter((k) => !k.startsWith('map:'))].filter(
                    Boolean
                  ),
                })
              }
            >
              <option value="">示意网格</option>
              {maps.map(([id, a]) => (
                <option key={id} value={id}>
                  {a.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <Tags
        label="关联条目"
        value={p.entries}
        items={new Map([...entries].map(([id, e]) => [id, e.kind + ' · ' + e.name]))}
        change={(entries) => patch({ entries })}
      />
      <Tags
        label="关联素材"
        value={p.media}
        items={new Map([...media].map(([id, a]) => [id, labels[a.kind] + ' · ' + a.title]))}
        change={(media) => patch({ media })}
      />
      <div className="row">
        <button type="button" onClick={() => pick(true)}>
          <LuPlus />
          从资料库选择
        </button>
        <label className="row" title="主持可按触发条件查阅方案，公开道具仍需单独操作">
          <input
            type="checkbox"
            checked={!!p.ready}
            onChange={(e) => patch({ ready: e.target.checked })}
          />
          供主持调用
        </label>
      </div>
      {terrain && p.ready && mapKey && (
        <label className="row">
          <input
            type="checkbox"
            checked={p.publicMap === mapKey}
            onChange={(e) => patch({ publicMap: e.target.checked ? mapKey : undefined })}
          />
          允许本方案展示整张底图（含未探索区域）
        </label>
      )}
      {panel && (
        <>
          <div className="kit-fields">
            <label>
              交互类型
              <select
                value={panel.kind}
                onChange={(ev) =>
                  patch({
                    panel: {
                      schema: 1,
                      mode: panel.mode,
                      text: panel.text,
                      kind: ev.target.value as PropPanel['kind'],
                    },
                  })
                }
              >
                {Object.entries(panels).map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              展示方式
              <select
                value={panel.mode}
                onChange={(ev) => panelPatch({ mode: ev.target.value as PropPanel['mode'] })}
              >
                {Object.entries(modes).map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            公开正文
            <textarea
              required
              rows={4}
              maxLength={4000}
              value={panel.text}
              placeholder={panel.kind === 'shop' ? '商品名|单价|库存|货币名' : '可供玩家阅读的内容'}
              onChange={(ev) => panelPatch({ text: ev.target.value })}
            />
          </label>
          {panel.kind === 'html' && (
            <>
              <label>
                HTML
                <textarea
                  rows={5}
                  maxLength={16000}
                  value={panel.html ?? ''}
                  onChange={(ev) => panelPatch({ html: ev.target.value })}
                />
              </label>
              <label>
                交互脚本
                <textarea
                  rows={3}
                  maxLength={4000}
                  value={panel.script ?? ''}
                  onChange={(ev) => panelPatch({ script: ev.target.value })}
                />
              </label>
            </>
          )}
          {panel.kind === 'radio' && (
            <label>
              频道
              <textarea
                value={channels}
                placeholder="98.5|节目内容"
                onChange={(ev) => tune(ev.target.value)}
              />
              {badChannels && <span role="alert">每行填写频率和节目，如 98.5|天气预报</span>}
            </label>
          )}
        </>
      )}
      {terrain && (
        <>
          <div className="kit-fields">
            {(m.mapVersion || !!m.mapVersions?.length) && (
              <label>
                探索版本
                <select
                  value={p.mapVersion ?? ''}
                  onChange={(ev) => patch({ mapVersion: ev.target.value || undefined })}
                >
                  <option value="">不绑定</option>
                  {[
                    ...new Set([...(m.mapVersion ? [m.mapVersion] : []), ...(m.mapVersions ?? [])]),
                  ].map((v) => (
                    <option key={v} value={v}>
                      {v === m.mapVersion ? '当前 · ' : ''}
                      {v.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </>
      )}
      <Tags
        label="关联其他方案"
        items={new Map(plans.filter((q) => q.id !== p.id).map((q) => [q.id, q.name]))}
        value={p.related}
        change={(related) => patch({ related })}
      />
      <div className="kit-fields">
        <label>
          结束条件
          <input
            maxLength={500}
            value={p.stop ?? ''}
            onChange={(ev) => patch({ stop: ev.target.value })}
          />
        </label>
        <label>
          主持备注
          <input
            maxLength={4000}
            value={p.notes ?? ''}
            onChange={(ev) => patch({ notes: ev.target.value })}
          />
        </label>
      </div>
    </>
  )
  const edited = p !== initial || resources !== original.resources
  const form = (dismiss: () => void) => (
    <form
      className={embedded ? 'kit-form map-layout' : 'kit-form'}
      onKeyDown={(e) => {
        if (!terrain || ['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName))
          return
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault()
          history(!e.shiftKey)
        }
      }}
      onSubmit={(ev) => {
        ev.preventDefault()
        if (valid) {
          edit({ ...savePlan(m, named), resources })
          dismiss()
        }
      }}
    >
      {terrain &&
        (surface ? (
          surface.active && surface.target && createPortal(board, surface.target)
        ) : (
          <div className="map-stage" data-zoom={zoom}>
            {board}
          </div>
        ))}
      <div className={embedded ? 'map-inspector' : 'kit-form'}>
        {terrain && (
          <>
            {mapKey && !mapKey.startsWith('map:draft-') && <BattleSettings key={mapKey} source={mapKey} grid={p.grid?.source===mapKey?p.grid:undefined}
              dnd={m.system==='dnd'} unit={u} change={change} save={grid=>patch({grid})}/>}
            <div className="piece-heading">
              <strong title="选中棋子后可点按地图、拖动或用方向键微调">
                棋子 <span>{units.length}</span>
              </strong>
              {!surface && (
                <button type="button" aria-pressed={zoom} onClick={() => magnify(!zoom)}>
                  {zoom ? '适应窗口' : '放大'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  select(units.length)
                  patch({
                    units: [
                      ...units,
                      {
                        side: '敌方',
                        x: 35 + (units.length % 4) * 10,
                        y: 40 + (Math.floor(units.length / 4) % 4) * 10,
                      },
                    ],
                  })
                }}
              >
                <LuPlus />
                添加棋子
              </button>
              {embedded && edited && (
                <button
                  className="save-deploy"
                  disabled={!valid}
                  title={valid ? '保存方案' : '请填写方案名称及必填的触发条件'}
                  aria-label="保存方案"
                  type="submit"
                >
                  <LuSave />
                  保存
                </button>
              )}
            </div>
            {u && (
              <>
                <div className="deploy-roster">
                  {units.map((v, i) => (
                    <button
                      type="button"
                      key={i}
                      aria-pressed={group.includes(i)}
                      onClick={(e) =>
                        multiple || e.shiftKey
                          ? selectMany(
                              group.includes(i) && group.length > 1
                                ? group.filter((n) => n !== i)
                                : [i, ...group.filter((n) => n !== i)]
                            )
                          : select(i)
                      }
                    >
                      <span className="piece-number" data-side={v.side}>
                        {i + 1}
                      </span>
                      <span className="piece-name">
                        {entries.get(v.entry ?? '')?.name ||
                          media.get(v.token ?? '')?.title ||
                          v.side}
                      </span>
                      {v.hidden && <LuEyeOff title="初始隐藏" />}
                      {(v.entry || v.token) && <small>{v.side}</small>}
                    </button>
                  ))}
                </div>
                <div className="row deploy-tools">
                  <button
                    type="button"
                    aria-label="撤销部署"
                    title="撤销部署"
                    disabled={!depths.undo}
                    onClick={() => history(true)}
                  >
                    <LuUndo2 />
                  </button>
                  <button
                    type="button"
                    aria-label="重做部署"
                    title="重做部署"
                    disabled={!depths.redo}
                    onClick={() => history(false)}
                  >
                    <LuRedo2 />
                  </button>
                  <button
                    type="button"
                    aria-label="多选"
                    aria-pressed={multiple}
                    disabled={!u}
                    title="拖框选择，或开启后逐个点选编号"
                    onClick={() => {
                      multi(!multiple)
                      if (multiple) select(selected)
                    }}
                  >
                    <LuScan />
                  </button>
                  <button
                    type="button"
                    disabled={!u}
                    title="复制所选棋子"
                    aria-label="复制"
                    onClick={duplicate}
                  >
                    <LuCopy />
                  </button>
                  {surface && u && (
                    <button
                      type="button"
                      aria-label="预览棋子视野"
                      title="在墙体与光照中从当前棋子位置模拟视野，不移动棋子"
                      onClick={() => surface.viewFrom({ x: u.x, y: u.y })}
                    >
                      <LuEye />
                    </button>
                  )}
                  {mapKey && !mapKey.startsWith('map:draft-') && (
                    <button
                      type="button"
                      aria-pressed={surface?.geometry ?? guide}
                      aria-label="墙线与光源范围"
                      title="叠加墙线、门窗与光源半径，不模拟遮挡"
                      onClick={() =>
                        surface ? surface.showGeometry(!surface.geometry) : showGuide(!guide)
                      }
                    >
                      <LuLayers />
                    </button>
                  )}
                </div>
                {group.length > 1 ? (
                  <div className="row fade-in">
                    <span role="status">已选 {group.length} 枚</span>
                    <button type="button" onClick={() => select(selected)}>
                      只选首枚
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const hidden = !group.every((i) => units[i].hidden)
                        patch({
                          units: units.map((v, i) => (group.includes(i) ? { ...v, hidden } : v)),
                        })
                      }}
                    >
                      {group.every((i) => units[i].hidden) ? '显示' : '隐藏'}
                    </button>
                    <button type="button" onClick={removeSelected}>
                      移除所选
                    </button>
                  </div>
                ) : (
                  <details className="map-fold" key={selected}>
                    <summary>
                      <LuChevronRight />
                      棋子属性
                    </summary>
                    <div className="kit-fields fade-in">
                      <label>
                        阵营
                        <select
                          value={u.side}
                          onChange={(ev) => change({ side: ev.target.value as Deployment['side'] })}
                        >
                          {sides.map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        人物或怪物
                        <select
                          value={u.entry ?? ''}
                          onChange={(ev) => change({ entry: ev.target.value || undefined })}
                        >
                          <option value="">按阵营占位</option>
                          {[...entries]
                            .filter(([, e]) => ['人物', 'NPC', '怪物', '角色'].includes(e.kind))
                            .map(([id, e]) => (
                              <option key={id} value={id}>
                                {e.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        棋子图像
                        <select
                          value={u.token ?? ''}
                          onChange={(ev) => change({ token: ev.target.value || undefined })}
                        >
                          <option value="">编号标记</option>
                          {[...media]
                            .filter(([, a]) => a.kind === 'token')
                            .map(([id, a]) => (
                              <option key={id} value={id}>
                                {a.title}
                              </option>
                            ))}
                        </select>
                      </label>
                      <div className="row">
                        <label>
                          <input
                            type="checkbox"
                            checked={!!u.hidden}
                            onChange={(ev) => change({ hidden: ev.target.checked })}
                          />{' '}
                          初始隐藏
                        </label>
                        <button type="button" onClick={removeSelected}>
                          <LuTrash2 />
                          移除棋子
                        </button>
                      </div>
                    </div>
                  </details>
                )}
              </>
            )}
          </>
        )}
        {!embedded && !byId.has(p.id) && (
          <div className="row prep-tabs">
            {(Object.keys(types) as ScenePlan['kind'][])
              .filter((k) => k !== 'battle' && k !== 'explore')
              .map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={p.kind === k}
                  onClick={() => {
                    if (k !== p.kind) {
                      set({
                        ...p,
                        kind: k,
                        panel: k === 'panel' ? newPlan(k).panel : undefined,
                        units: undefined,
                      })
                      select(0)
                    }
                  }}
                >
                  {types[k]}
                </button>
              ))}
          </div>
        )}
        {embedded ? (
          <details className="map-fold" open={!byId.has(p.id)}>
            <summary>
              <LuChevronRight />
              方案设置
            </summary>
            <div className="kit-form fade-in">
              {settings}
              {edited && (
                <button type="button" onClick={dismiss}>
                  放弃修改
                </button>
              )}
              {byId.has(p.id) && (
                <DeletePlan
                  m={original}
                  plan={byId.get(p.id)!}
                  edit={edit}
                  done={dismiss}
                  label={p.kind === 'battle' ? '删除遭遇' : '删除'}
                />
              )}
            </div>
          </details>
        ) : (
          settings
        )}
        {!embedded && (
          <div className="row scene-stage-actions">
            {byId.has(p.id) && (
              <DeletePlan
                m={original}
                plan={byId.get(p.id)!}
                edit={edit}
                done={dismiss}
                label={p.kind === 'battle' ? '删除遭遇' : '删除'}
              />
            )}
            {panel && preview && (
              <button type="button" disabled={!valid} onClick={() => preview(named)}>
                预览
              </button>
            )}
            <button type="button" onClick={dismiss}>
              取消
            </button>
            <button disabled={!valid} type="submit">
              <LuSave />
              保存方案
            </button>
          </div>
        )}
      </div>
    </form>
  )
  return (
    <>
      {picking && (
        <ResourcePicker
          value={[]}
          initialKind={terrain ? 'token' : 'gallery'}
          onClose={() => pick(false)}
          onConfirm={(items) => {
            stage(
              combine([...(resources ?? []), ...items.filter((item) => !media.has(keyOf(item)))])
            )
            patch({ media: [...new Set([...p.media, ...items.map(keyOf)])] })
            pick(false)
          }}
        />
      )}
      {embedded ? (
        form(close)
      ) : (
        <PrepDialog
          width={820}
          title={(byId.has(p.id) ? '编辑' : '新建') + ' · ' + types[p.kind]}
          close={close}
        >
          {form}
        </PrepDialog>
      )}
    </>
  )
}
