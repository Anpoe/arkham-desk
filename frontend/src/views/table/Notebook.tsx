import {PlanProvider,SceneResources,Clip} from './SceneResources'
import EntryDialog from './EntryDialog'
import EntryGallery from './EntryGallery'
import { planShelf } from './scenePlans'
import { getPrepTools } from './prepTemplates'
import { PrepReport } from './PrepReferences'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  LuLayoutGrid,
  LuUsers,
  LuBuilding2,
  LuMapPin,
  LuCalendar,
  LuSearch,
  LuImages,
  LuMap,
  LuFilm,
  LuPlus,
  LuLock,
  LuNetwork,
  LuClock,
  LuWaypoints,
  LuNotebookPen,
  LuList,
  LuSkull,
  LuFlag,
  LuGem,
  LuDices,
} from 'react-icons/lu'

import SegmentControl from '../../components/campaigns/SegmentControl'

import NoteMap from './NoteMap'
import SceneDesk from './SceneDesk'
import type { Entry, Module } from './store'
import './notes.css'

type Props = { m: Module; edit: (patch: Partial<Module>) => void }
const cocTabs = [
  ['人物', LuUsers],
  ['怪物', LuSkull],
  ['组织', LuBuilding2],
  ['地点', LuMapPin],
  ['事件', LuCalendar],
  ['线索', LuSearch],
  ['场景', LuFilm],
  ['时间线', LuClock],
  ['随机表', LuDices],
  ['素材', LuImages],
  ['地图', LuMap],
  ['更多', LuList],
  ['规划图', LuWaypoints],
] as const
const dndTabs = [
  ['人物', LuUsers],
  ['派系', LuFlag],
  ['地点', LuMapPin],
  ['怪物', LuSkull],
  ['任务', LuNotebookPen],
  ['宝藏与物品', LuGem],
  ['传闻与线索', LuSearch],
  ['场景', LuFilm],
  ['时间线', LuClock],
  ['随机表', LuDices],
  ['素材', LuImages],
  ['地图', LuMap],
  ['更多', LuList],
  ['规划图', LuWaypoints],
] as const
export function Notebook({
  m,
  edit,
  open,
  mode,
  setMode,
  kind,
  filter,
  kinds,
  create,
  reuse,
  media,
  chooseMedia,
  q,
  search,
}: Props & {
  open: (e: Entry) => void
  mode: string
  setMode: (s: string) => void
  kind: string
  filter: (s: string) => void
  kinds: string[]
  reuse?: React.ReactNode
  create: (category?: string) => void
  chooseMedia: () => void
  media: { choose: () => void; archive: () => void; canArchive: boolean }
  q: string
  search: (s: string) => void
}) {
  const [trail, pin] = useState<string[]>([])
  const [gallery, setGallery] = useState(false)
  const [tag, select] = useState('')
  const [people, only] = useState(false)
  const [dialog, show] = useState('')
  const [view, setView] = useState<'desk' | 'library'>('desk')
  const [scene,setScene] = useState('')
  const [target, setTarget] = useState('')
  function library(tab: string, id = '') {
    setTarget(id)
    setSwitched(true)
    setView('library')
    select('')
    setMode(['规划图', '时间线', '素材', '地图'].includes(tab) ? tab : '分类笔记')
    filter(kinds.includes(tab) ? tab : '')
  }
  const entries = m.entries
  const prepTools = getPrepTools(m.system)
  const tabs = m.system === 'dnd' ? dndTabs : cocTabs
  const tags = [...new Set(entries.flatMap((e) => e.tags ?? []))]
  const [switched, setSwitched] = useState(false)
  const category = mode === '分类笔记'
  const timeline = mode === '时间线'
  const isExtraKind = (k: string) => !tabs.some(([key]) => key === k)
  const more = category && (!kind || isExtraKind(kind))
  const activeTab = more ? '更多' : category ? kind : mode
  const extraKinds = more
    ? [...new Set([...kinds, ...entries.map((e) => e.kind)])].filter(isExtraKind)
    : []
  const list = entries.filter(
    (e) =>
      (timeline
        ? ['事件', '时间线'].includes(e.kind) || e.when
        : kind
          ? e.kind === kind
          : isExtraKind(e.kind)) &&
      (!tag || !tags.includes(tag) || e.tags?.includes(tag)) &&
      [e.name, e.text, e.identity, e.appearance, e.goal, e.disclosure, e.when, ...(e.tags ?? [])]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase())
  )
  if (timeline) list.sort((a, b) => (a.order ?? 99999) - (b.order ?? 99999))
  const cards = trail.map((id) => entries.find((e) => e.id === id)).filter((e): e is Entry => !!e)
  const graphPanel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!trail.length) graphPanel.current?.focus({ preventScroll: true })
  }, [trail])
  function inspect(e: Entry) {
    pin((prev) => [...prev.filter((id) => id !== e.id), e.id])
  }
  const notes = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const button = notes.current?.querySelector<HTMLElement>('[aria-label="备团视图"] [aria-pressed="true"]')
    const bar = button?.parentElement
    if (!bar || !button || bar.scrollWidth <= bar.clientWidth) return
    const offset = button.getBoundingClientRect().left - bar.getBoundingClientRect().left
    bar.scrollLeft += offset + (button.offsetWidth - bar.clientWidth) / 2
  }, [activeTab, view])
  const showDesk =
    view === 'desk' && mode !== '编辑' && mode !== '规划图' && mode !== '素材' && mode !== '地图'
  return (
    <PlanProvider m={m} edit={edit}><div className="notes" ref={notes}>
      <SegmentControl
        label="备团主视图"
        value={showDesk ? 'desk' : 'library'}
        options={[
          {
            key: 'desk',
            label: (
              <>
                <LuFilm />
                <span>场景总台</span>
              </>
            ),
          },
          {
            key: 'library',
            label: (
              <>
                <LuList />
                <span>资料库</span>
              </>
            ),
          },
        ]}
        onChange={(v) => {
          setScene('')
          setSwitched(true)
          if (v === 'desk') {
            setView('desk')
            setMode('分类笔记')
          } else {
            setView('library')
          }
        }}
      />
      {showDesk ? (
        <div key="scene-desk" className={'note-content' + (switched ? ' fade-in' : '')}>
          <SceneDesk
            resources={id => {
              setScene(id)
              library('素材')
            }}
            m={m}
            edit={edit}
            inspect={inspect}
            openEdit={open}
            create={create}
            openGraph={() => {
              setSwitched(true)
              setMode('规划图')
            }}
            onOpenLibrary={() => {
              setSwitched(true)
              setView('library')
            }}
          />
        </div>
      ) : (
        <>
          <SegmentControl
            label="备团视图"
            value={activeTab}
            options={tabs.map(([key, Icon]) => ({
              key,
              label: (
                <>
                  <Icon />
                  <span title={prepTools[key]?.purpose}>{key}</span>
                </>
              ),
            }))}
            onChange={(v) => {
              if (v === activeTab) return
              if (mode !== '地图' && mode !== '素材') setScene('')
              library(v)
            }}
          />
          <div key={mode + ':' + kind} className={'note-content' + (switched ? ' fade-in' : '')}>
            {mode === '素材' || mode === '地图' ? (
              <SceneResources actions={media} shelf={mode} scene={scene} setScene={setScene} inspect={inspect}
                  target={target} locate={p => library(planShelf(p.kind), p.id)} choose={chooseMedia}/>

            ) : mode === '编辑' ? (
              <div className="row">
                <button
                  onClick={() => {
                    setSwitched(true)
                    setMode('分类笔记')
                    filter('')
                  }}
                >
                  返回列表
                </button>
                {reuse}
                <button onClick={() => create()}>
                  <LuPlus />
                  添加条目
                </button>
              </div>
            ) : mode === '规划图' ? (
              <NoteMap
                entries={entries}
                people={false}
                planning
                change={(entries) => edit({ entries })}
                open={inspect}
              />
            ) : (
              <>
                <div className="row note-tools">
                  {category && (
                    <button
                      title={gallery ? '列表视图' : '卡片视图'}
                      aria-label={gallery ? '列表视图' : '卡片视图'}
                      aria-pressed={gallery}
                      onClick={() => setGallery(!gallery)}
                    >
                      {gallery ? <LuList /> : <LuLayoutGrid />}
                    </button>
                  )}
                  <input
                    type="search"
                    aria-label="搜索笔记"
                    placeholder="搜索名称、身份、描述或标签"
                    value={q}
                    onChange={(e) => search(e.target.value)}
                  />
                  <select
                    aria-label="标签筛选"
                    value={tag}
                    onChange={(e) => select(e.target.value)}
                  >
                    <option value="">全部标签</option>
                    {tags.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                  <PrepReport m={m} inspect={inspect} />
                  <button onClick={() => show('备忘录')}>
                    <LuNotebookPen />
                    备忘录
                  </button>
                </div>
                <div key={'heading' + mode + kind} className="row note-heading">
                  <h2>
                    {timeline ? '时间线' : (kind || '更多') + '列表'} <small>{list.length}</small>
                  </h2>
                  {category && (m.system !== 'dnd' || kind === '人物') && (
                    <button
                      onClick={() => {
                        only(kind === '人物')
                        show(kind === '人物' ? '人物关系图' : '关系图')
                      }}
                    >
                      <LuNetwork />
                      {m.system === 'dnd' ? '人物关系图' : '关系图'}
                    </button>
                  )}
                  {more && (
                    <select
                      aria-label="条目分类"
                      value={kind}
                      onChange={(e) => filter(e.target.value)}
                    >
                      <option value="">更多分类</option>
                      {extraKinds.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  )}
                  {reuse}
                  <button
                    className="note-add"
                    onClick={() => create(timeline ? '事件' : kind || '便签')}
                  >
                    <LuPlus />
                    新建{timeline ? '事件' : kind || '条目'}
                  </button>
                </div>
                {timeline || gallery ? (
                  <EntryGallery
                    key={mode + kind}
                    m={m}
                    timeline={timeline}
                    list={list}
                    inspect={inspect}
                  />
                ) : (
                  <div key={mode + kind} className="note-list">
                    {category && (
                      <div className="note-item note-columns">
                        <span>{kind === '人物' ? '身份' : '分类'}</span>
                        <span>{kind === '人物' ? '姓名' : '名称'}</span>
                        <span>{kind === '人物' ? '外貌描述' : '摘要'}</span>
                        <span>标签</span>
                      </div>
                    )}
                    {list.map((e) => (
                      <button className="note-item" key={e.id} onClick={() => inspect(e)}>
                        <small>
                          {timeline
                            ? e.when || '时间待定'
                            : kind === '人物'
                              ? e.identity || '—'
                              : e.kind}
                        </small>
                        <strong>
                          {e.name} <Clip id={e.id}/>
                          {e.secret && <LuLock size={12} />}
                        </strong>
                        <span>{kind === '人物' && category ? e.appearance || e.text : e.text}</span>
                        <span>
                          {e.tags?.map((t) => (
                            <em key={t}>{t}</em>
                          ))}
                        </span>
                      </button>
                    ))}
                    {!list.length && <p>暂无匹配的{timeline ? '事件' : kind || '笔记'}</p>}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
      {(dialog || cards.length > 0) && (
        <EntryDialog
          m={m}
          cards={cards}
          title={dialog}
          width={dialog === '备忘录' ? 780 : 1200}
          inspect={inspect}
          remove={(e) => pin(trail.filter((id) => id !== e.id))}
          close={() => (cards.length ? pin([]) : show(''))}
          edit={(item) => {
            pin([])
            show('')
            open(item)
          }}
        >
          {dialog === '备忘录' ? (
            <textarea
              rows={12}
              aria-label="备忘录"
              value={m.memo ?? ''}
              onChange={(e) => edit({ memo: e.target.value })}
            />
          ) : (
            dialog && (
              <div hidden={!!cards.length} tabIndex={-1} ref={graphPanel}>
                {m.system !== 'dnd' && (
                  <label>
                    <input
                      type="checkbox"
                      checked={people}
                      onChange={(e) => only(e.target.checked)}
                    />{' '}
                    只看人物
                  </label>
                )}
                <NoteMap
                  key={String(m.system === 'dnd' ? true : people)}
                  entries={entries}
                  people={m.system === 'dnd' ? true : people}
                  planning={false}
                  change={(entries) => edit({ entries })}
                  open={inspect}
                />
              </div>
            )
          )}
        </EntryDialog>
      )}
    </div></PlanProvider>
  )
}
