import Link from '../../components/ResourceLink'
import { useState } from 'react'
import {
  LuBookOpen,
  LuExternalLink,
  LuImages,
  LuMap,
  LuPaperclip,
  LuScanLine,
} from 'react-icons/lu'
import { resourceThumb } from './ResourcePicker'
import { combine, keyOf, labels, resourceLink } from './moduleResources'
import type { Module } from './store'
import { ghostBtn } from '../../components/characters/characterStyles'

export default function ModuleShelf({
  inline = false,
  initial,
  m,
  choose,
  archive,
  canArchive,
}: {
  inline?: boolean
  initial: string
  m: Module
  choose: () => void
  archive: () => void
  canArchive: boolean
}) {
  const [failed, setFailed] = useState<Set<string>>(() => new Set())
  const [tab, setTab] = useState(initial)
  const list = combine([...(m.resources ?? []), ...(m.assets ?? [])])

  const filters = [...new Set(['全部', '地图', '画廊', ...list.map((r) => labels[r.kind])])]
  const active = filters.includes(tab) ? tab : '全部'
  const visible = list.filter((r) => active === '全部' || labels[r.kind] === active)
  return (
    <section className={inline ? 'prep-shelf prep-media' : 'prep-shelf'}>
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
            const caption = [
              r.originTitle || labels[r.kind],
              r.kind === 'book' ? (r.first ?? 1) + ' – ' + (r.last ?? r.pages ?? 1) + ' 页' : '',
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <Link
                key={keyOf(r)}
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
                <LuExternalLink />
              </Link>
            )
          })}
        </div>
      )}
    </section>
  )
}
