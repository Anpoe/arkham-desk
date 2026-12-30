import {Clip} from "./SceneResources"
import {
  LuLock,
  LuUserRound,
  LuMapPin,
  LuPackage,
  LuNetwork,
  LuBookOpen,
  LuScroll,
  LuSearch,
  LuCalendar,
  LuSkull,
  LuFlag,
  LuGem,
  LuDices,
  LuNotebookPen,
} from 'react-icons/lu'
import { mediaUrl } from '../../api'
import type { Entry, Module } from './store'
const icons = {
  人物: LuUserRound,
  地点: LuMapPin,
  物品: LuPackage,
  宝藏与物品: LuGem,
  线索: LuSearch,
  传闻与线索: LuSearch,
  事件: LuCalendar,
  怪物: LuSkull,
  派系: LuFlag,
  任务: LuNotebookPen,
  随机表: LuDices,
}
export default function EntryGallery({
  m,
  list,
  timeline,
  inspect,
}: {
  m: Module
  list: Entry[]
  timeline: boolean
  inspect: (e: Entry) => void
}) {
  const byId = new Map(m.entries.map((e) => [e.id, e]))
  const inbound = new Map<string, Entry[]>()
  for (const e of m.entries)
    for (const l of e.links ?? []) {
      const refs = inbound.get(l.to) ?? []
      refs.push(e)
      inbound.set(l.to, refs)
    }
  const art = new Map(m.assets?.map((a) => [a.entryId, a]))
  return (
    <div className={'fade-in ' + (timeline ? 'folio-events' : 'folio-grid')}>
      {list.map((e) => {
        const Icon = icons[e.kind as keyof typeof icons] ?? LuScroll
        const asset = art.get(e.id)
        const neighbors = [
          ...new Set([...(e.links ?? []).map((l) => byId.get(l.to)), ...(inbound.get(e.id) ?? [])]),
        ].filter((n): n is Entry => !!n)
        const people = neighbors.filter((n) => n.kind === '人物')
        const place = neighbors.find((n) => n.kind === '地点')
        const summary = e.identity || e.appearance || e.text
        return (
          <button className="folio-card" key={e.id} onClick={() => inspect(e)}>
            {timeline ? (
              <span className="folio-time">
                <LuCalendar />
                {e.when || '时间待定'}
              </span>
            ) : (
              <span className="folio-art">
                {asset ? (
                  <img
                    loading="lazy"
                    alt=""
                    src={mediaUrl(
                      asset.id.startsWith('draft-')
                        ? '/table/media/draft/' + encodeURIComponent(asset.id)
                        : '/maps/' + encodeURIComponent(asset.id) + '/file'
                    )}
                  />
                ) : (
                  <span className="folio-seal">
                    <Icon />
                  </span>
                )}
              </span>
            )}
            <span className="folio-detail">
              <strong>
                {e.name || '未命名'}
                <Clip id={e.id}/>
                {e.secret && <LuLock aria-label="主持人可见" />}
              </strong>
              <span className="record-meta">
                <span>{e.kind}</span>
                {!!e.page && (
                  <span>
                    <LuBookOpen />第 {e.page} 页
                  </span>
                )}
                {!!neighbors.length && (
                  <span>
                    <LuNetwork aria-label="关联" />
                    {neighbors.length}
                  </span>
                )}
              </span>
              {summary && <span className="folio-summary">{summary}</span>}
              {(e.kind === '地点' || timeline) && place && (
                <span>
                  <LuMapPin />
                  {place.name}
                </span>
              )}
              {(timeline || e.kind === '物品') && !!people.length && (
                <span>
                  <LuUserRound />
                  {people.map((n) => n.name).join('、')}
                </span>
              )}
              {!!e.tags?.length && (
                <span>
                  {e.tags.map((t) => (
                    <em key={t}>{t}</em>
                  ))}
                </span>
              )}
            </span>
          </button>
        )
      })}
      {!list.length && <p>暂无匹配的{timeline ? '事件' : '笔记'}</p>}
    </div>
  )
}
