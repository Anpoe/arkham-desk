import ImageEditor from '../../components/images/ImageEditor'
import Link from '../../components/ResourceLink'
import { useState } from 'react'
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
import { combine, keyOf, labels, resourceLink, type Attachment } from './moduleResources'
import type { Module } from './store'
import { ghostBtn } from '../../components/characters/characterStyles'

export default function ModuleShelf({
  inline = false,
  initial,
  m,
  edit,
  choose,
  archive,
  canArchive,
}: {
  inline?: boolean
  initial: string
  m: Module
  edit?: (patch: Partial<Module>) => void
  choose: () => void
  archive: () => void
  canArchive: boolean
}) {
  const [editing, setEditing] = useState<Attachment>()
  const [versions, refresh] = useState<Record<string, number>>({})
  const [failed, setFailed] = useState<Set<string>>(() => new Set())
  const [busyKey, setBusyKey] = useState('')
  const [tab, setTab] = useState(initial)
  const list = combine([...(m.resources ?? []), ...(m.assets ?? [])])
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

  async function handleRemove(r: Attachment) {
    if (!edit) return
    if (!window.confirm(`确定永久删除「${r.title}」及其源文件吗？此操作无法撤销。`)) return
    const k = keyOf(r)
    setBusyKey(k)
    try {
      await api.post('/table/media/delete', { id: r.id, kind: r.kind })
      if (assetKeys.has(k)) {
        edit({ assets: (m.assets ?? []).filter((item) => keyOf(item) !== k) })
      } else {
        edit({ resources: (m.resources ?? []).filter((item) => keyOf(item) !== k) })
      }
    } catch (e) {
      window.alert(String(e))
    } finally {
      setBusyKey('')
    }
  }

  const filters = [...new Set(['全部', '地图', '画廊', ...list.map((r) => labels[r.kind])])]
  const active = filters.includes(tab) ? tab : '全部'
  const visible = list.filter((r) => active === '全部' || labels[r.kind] === active)
  return (
    <section className={inline ? 'prep-shelf prep-media' : 'prep-shelf'}>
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
            refresh((v) => ({ ...v, [result.id]: Date.now() }))
          }}
        />
      )}
      <div className="row">
        <h2>
          {inline ? (
            active === '地图' ? (
              <>
                <LuMap />
                地图
              </>
            ) : (
              <>
                <LuImages />
                图片
              </>
            )
          ) : (
            <>
              <LuPaperclip />
              已关联
            </>
          )}{' '}
          <small>{inline ? visible.length : list.length}</small>
        </h2>
        {canArchive && (
          <button
            style={ghostBtn}
            onClick={archive}
            title="提取 PDF 中的地图、插画和人物立绘，可独立于 AI 解析使用"
          >
            <LuScanLine />
            提取图片
          </button>
        )}
        <button style={ghostBtn} onClick={choose}>
          <LuBookOpen />
          选择资源
        </button>
      </div>
      {!inline && filters.length > 2 && (
        <div className="row prep-tabs">
          {filters.map((t) => (
            <button key={t} aria-pressed={active === t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      {!visible.length && <p>尚未关联{active === '全部' ? '资源' : active + '素材'}</p>}
      {!!visible.length && (
        <div key={active} className="prep-assets">
          {visible.map((r) => {
            const thumb = resourceThumb(r)
            const version = versions[r.id]
            const caption = [
              r.originTitle || labels[r.kind],
              r.kind === 'book' ? (r.first ?? 1) + ' – ' + (r.last ?? r.pages ?? 1) + ' 页' : '',
            ]
              .filter(Boolean)
              .join(' · ')
            const k = keyOf(r)
            const isAsset = assetKeys.has(k)
            const currentCat = r.category || (r.kind === 'map' ? '地图' : 'CG')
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
                    src={
                      version
                        ? thumb + (thumb.includes('?') ? '&' : '?') + 'edit=' + version
                        : thumb
                    }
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
                <LuExternalLink />
              </Link>
            )
            if (!inline || !edit) return linkEl
            return (
              <div className="prep-media-card" key={k}>
                {linkEl}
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
                    <small>{labels[r.kind]}</small>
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
                  <button
                    type="button"
                    className="prep-media-del-btn"
                    disabled={busyKey === k}
                    aria-label={`删除${r.title}`}
                    title="永久删除源文件及模组关联"
                    onClick={() => void handleRemove(r)}
                  >
                    <LuTrash2 size={13} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
