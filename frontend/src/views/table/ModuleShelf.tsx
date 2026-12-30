import MediaOptions from './MediaOptions'
import MapWorkshop from './MapWorkshopButton'
import { flushSync } from 'react-dom'
import PrepDialog from './PrepDialog'
import ImageEditor from '../../components/images/ImageEditor'
import Link from '../../components/ResourceLink'
import { useRef, useState } from 'react'
import {
  LuBookOpen,
  LuExternalLink,
  LuImages,
  LuMap,
  LuPaperclip,
  LuScanLine,
  LuCrop,
  LuTrash2,
} from 'react-icons/lu'
import api from '../../api/client'
import { resourceThumb } from './ResourcePicker'
import { categories, classify } from './art'
import {
  linkedResources,
  combine,
  keyOf,
  labels,
  resourceLink,
  type Attachment,
} from './moduleResources'
import { useTable, type Module } from './store'
import { ghostBtn } from '../../components/characters/characterStyles'

export default function ModuleShelf({
  inline = false,
  fileKeys,
  mapScene,
  toolbar,
  imageTools,
  children,
  initial,
  m,
  edit,
  choose,
  archive,
  canArchive,
}: {
  inline?: boolean
  mapScene?: string
  fileKeys?: Set<string>
  toolbar?: React.ReactNode
  imageTools?: React.ReactNode
  children?: React.ReactNode
  initial: string
  m: Module
  edit?: (patch: Partial<Module>) => void
  choose: () => void
  archive: () => void
  canArchive: boolean
}) {
  const [editing, setEditing] = useState<Attachment>()
  const [failed, setFailed] = useState<Set<string>>(() => new Set())
  const [busyKey, setBusyKey] = useState('')
  const [tab, setTab] = useState(initial)
  const list = combine([...linkedResources(m), ...(m.assets ?? [])])
  const assetKeys = new Set((m.assets ?? []).map(keyOf))

  async function handleCategoryChange(r: Attachment, nextCategory: string) {
    if (!edit || !assetKeys.has(keyOf(r))) return
    if (
      (nextCategory === '地图') !== (r.kind === 'map') &&
      !r.id.startsWith('draft-') &&
      !window.confirm('切换为该类型后将自动关联对应共享库，原文件保留。继续吗？')
    ) {
      return
    }
    const k = keyOf(r)
    setBusyKey(k)
    try {
      const updated = await classify(m, r, nextCategory)
      edit({
        assets: (m.assets ?? []).map((item) =>
          keyOf(item) === k ? { ...updated, recognized: '手动' } : item
        ),
      })
    } catch (e) {
      window.alert(String(e))
    } finally {
      setBusyKey('')
    }
  }

  const table = useTable()
  const [removal, setRemoval] = useState<{ module: Module; file: Attachment; permanent: boolean }>()
  const cancel = useRef<HTMLButtonElement>(null)
  const target = removal?.module === m ? removal.file : undefined
  const permanent = !!removal?.permanent
  const impacted = target
    ? (m.scenePlans ?? []).filter(
        (p) => p.media.includes(keyOf(target)) || p.units?.some((u) => u.token === keyOf(target))
      )
    : []

  async function handleRemove(r: Attachment) {
    if (!edit || busyKey) return
    const k = keyOf(r)
    const change: Partial<Module> = {
      assets: m.assets?.filter((item) => keyOf(item) !== k),
      resources: m.resources?.filter((item) => keyOf(item) !== k),
    }
    if (impacted.length)
      change.scenePlans = m.scenePlans?.map((p) => {
        if (!impacted.includes(p)) return p
        const next = { ...p, media: p.media.filter((key) => key !== k) }
        if (p.publicMap === k) delete next.publicMap
        if (r.kind === 'map') next.ready = false
        if (p.kind === 'cue' && !next.media.length) next.ready = false
        if (p.units)
          next.units = p.units.map((u) => {
            if (u.token !== k) return u
            const unit = { ...u }
            delete unit.token
            return unit
          })
        return next
      })
    setRemoval(undefined)
    if (!permanent) {
      edit(change)
      return
    }
    setBusyKey(k)
    let saved = false
    try {
      if (!table?.savedRevision || table.syncBlocked) throw Error('请先完成备团同步。')
      flushSync(() => edit(change))
      await table.savedRevision(true)
      saved = true
      const result = (await api.post('/table/media/delete', {
        id: r.id,
        kind: r.kind,
        deleteSource: true,
      })) as { deletedSource: boolean }
      if (!result?.deletedSource) window.alert('已移除关联，未找到对应源文件。')
    } catch (e) {
      window.alert(
        (saved ? '已移除备团关联，未确认源文件删除。' : '尚未确认备团保存，未删除源文件。') +
          String(e)
      )
    } finally {
      setBusyKey('')
    }
  }

  const filters = [...new Set(['全部', '地图', '画廊', ...list.map((r) => labels[r.kind])])]
  const active = inline ? initial : filters.includes(tab) ? tab : '全部'
  const visible = list.filter((r) =>
    fileKeys
      ? fileKeys.has(keyOf(r))
      : active === '素材'
        ? r.kind !== 'map'
        : active === '全部' || labels[r.kind] === active
  )
  return (
    <section className={inline ? 'kit-hub prep-media unified-library' : 'prep-shelf'}>
      {target && (
        <PrepDialog
          title="移除素材"
          width={440}
          close={() => setRemoval(undefined)}
          initialFocusRef={cancel}
        >
          {(dismiss) => (
            <>
              <p style={{ overflowWrap: 'anywhere' }}>从当前备团移除「{target.title}」？</p>
              {!!impacted.length && (
                <p>将解除 {impacted.length} 个方案中的素材关联，保留方案和棋子位置。</p>
              )}
              <label className="row" style={{ cursor: 'pointer', minHeight: 40 }}>
                <input
                  type="checkbox"
                  checked={permanent}
                  onChange={(e) =>
                    setRemoval({ module: m, file: target, permanent: e.target.checked })
                  }
                />
                同时删除源文件
              </label>
              <p
                aria-live="polite"
                style={{ color: permanent ? 'var(--danger)' : 'var(--text-dim)' }}
              >
                {permanent
                  ? '将永久删除资料库中的源文件，无法撤销。仍被引用时会保留源文件。'
                  : '保留源文件和其他备团中的关联。'}
              </p>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" ref={cancel} onClick={dismiss}>
                  取消
                </button>
                <button
                  type="button"
                  style={
                    permanent
                      ? { background: 'var(--danger-fill)', color: 'var(--on-danger)' }
                      : { background: 'var(--gold)', color: 'var(--on-accent)' }
                  }
                  onClick={() => void handleRemove(target)}
                >
                  {permanent ? '移除并永久删除' : '仅移除关联'}
                </button>
              </div>
            </>
          )}
        </PrepDialog>
      )}
      {editing && edit && (
        <ImageEditor
          id={editing.id}
          onClose={() => setEditing(undefined)}
          onSave={(result) => {
            if (assetKeys.has(keyOf(editing)))
              edit({
                assets: m.assets?.map((a) =>
                  keyOf(a) === keyOf(editing) ? { ...a, ...result } : a
                ),
              })
            setFailed(new Set())
          }}
        />
      )}
      <div className={inline ? 'row library-tools' : 'row'}>
        {inline ? (
          toolbar
        ) : (
          <h2>
            <LuPaperclip /> 已关联 <small>{list.length}</small>
          </h2>
        )}
        {edit && (active === '地图' || active === '全部') && (
          <MapWorkshop
            initial={inline ? visible.find((a) => a.kind === 'map')?.id : undefined}
            scene={mapScene}
            compact={inline}
            m={m}
            edit={edit}
          />
        )}
        {canArchive && (
          <button
            style={inline ? undefined : ghostBtn}
            onClick={archive}
            title="提取 PDF 中的地图、插画和人物立绘，可独立于 AI 解析使用"
          >
            <LuScanLine />
            提取图片
          </button>
        )}
        <button style={inline ? undefined : ghostBtn} onClick={choose}>
          <LuBookOpen />
          选择资源
        </button>
      </div>
      {imageTools}
      {!inline && filters.length > 2 && (
        <div className="row prep-tabs">
          {filters.map((t) => (
            <button key={t} aria-pressed={active === t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      {!inline && !visible.length && <p>尚未关联{active === '全部' ? '资源' : active + '素材'}</p>}
      {(inline || !!visible.length) && (
        <div key={active} className={inline ? 'kit-cards fade-in' : 'prep-assets'}>
          {children}
          {visible.map((r) => {
            const thumb = resourceThumb(r)
            const caption = [
              r.originTitle || labels[r.kind],
              r.kind === 'book' ? (r.first ?? 1) + ' – ' + (r.last ?? r.pages ?? 1) + ' 页' : '',
            ]
              .filter(Boolean)
              .join(' · ')
            const k = keyOf(r)
            const isAsset = assetKeys.has(k)
            const currentCat = r.category || (r.kind === 'map' ? '地图' : 'CG')
            const sourceBook =
              r.kind === 'book' && m.documents?.some((d) => !d.local && d.id === r.id)
            const options = inline && edit && (r.kind === 'gallery' || r.kind === 'map')
            const linkEl = (
              <Link
                key={inline && edit ? undefined : k}
                to={resourceLink(r)}
                reloadDocument={r.id.startsWith('draft-')}
                onClick={(event) => {
                  if (!r.id.startsWith('draft-')) return
                  event.preventDefault()
                  const image = event.currentTarget.querySelector('img')
                  if (image) void image.requestFullscreen?.().catch(() => undefined)
                }}
                title={r.title + ' · ' + caption}
              >
                {thumb && !failed.has(thumb) ? (
                  <img
                    onError={() => setFailed((prev) => new Set(prev).add(thumb))}
                    loading="lazy"
                    src={thumb}
                    alt=""
                  />
                ) : r.kind === 'map' ? (
                  <LuMap />
                ) : (
                  <LuImages />
                )}
                <span>
                  <strong>{r.title}</strong>
                  <small>{caption}</small>
                </span>
                {!options && <LuExternalLink />}
              </Link>
            )
            if (!inline || !edit) return linkEl
            return (
              <div className="prep-media-card" key={k}>
                {linkEl}
                {options && (
                  <MediaOptions
                    item={r}
                    module={m}
                    disabled={!!busyKey}
                    save={(patch) => {
                      const update = (items: Attachment[]) =>
                        items.map((a) => (keyOf(a) === k ? { ...a, ...patch } : a))
                      edit({
                        ...(m.assets?.some((a) => keyOf(a) === k)
                          ? { assets: update(m.assets) }
                          : {}),
                        ...(m.resources?.some((a) => keyOf(a) === k)
                          ? { resources: update(m.resources) }
                          : {}),
                      })
                    }}
                  />
                )}
                <div className="prep-media-card-actions">
                  {isAsset ? (
                    <select
                      aria-label={`${r.title}的类型`}
                      disabled={busyKey === k}
                      value={categories.includes(currentCat) ? currentCat : 'CG'}
                      onChange={(e) => void handleCategoryChange(r, e.target.value)}
                    >
                      {categories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  ) : (
                    caption !== labels[r.kind] && <small>{labels[r.kind]}</small>
                  )}
                  {(r.kind === 'map' || r.kind === 'gallery') && (
                    <button
                      type="button"
                      className="prep-media-del-btn prep-media-edit"
                      title="编辑图片"
                      aria-label={'编辑图片' + r.title}
                      disabled={busyKey === k}
                      onClick={() => setEditing(r)}
                    >
                      <LuCrop size={14} />
                    </button>
                  )}
                  {sourceBook ? (
                    <button
                      type="button"
                      className="prep-media-del-btn"
                      title="在选择资源中管理原书及页码"
                      aria-label={'管理原书' + r.title}
                      onClick={choose}
                    >
                      <LuBookOpen size={14} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="prep-media-del-btn"
                      disabled={!!busyKey}
                      aria-label={`删除${r.title}`}
                      title="从备团移除，可选删除源文件"
                      onClick={() => setRemoval({ module: m, file: r, permanent: false })}
                    >
                      <LuTrash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
