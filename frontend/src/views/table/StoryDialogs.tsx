import { useRef, useState } from 'react'
import { LuBookOpen, LuCheck } from 'react-icons/lu'
import { goldBtn } from '../../components/characters/characterStyles'
import PrepDialog from './PrepDialog'
import type { Module } from './store'
import type { Story } from './story'
import { chapterOrder } from './campaign'
import ChapterOrder from './ChapterOrder'

export function StoryEditor({
  story,
  stories,
  modules,
  close,
  save,
}: {
  story?: Story
  stories: Story[]
  modules: Module[]
  close: () => void
  save: (name: string, ids: Set<string>, campaign: boolean) => void
}) {
  const [name, rename] = useState(story?.name ?? '')
  const [campaign, setCampaign] = useState(!!story?.campaign)
  const [ids, select] = useState(
    () =>
      new Set(
        story
          ? chapterOrder(
              story,
              modules.filter((m) => m.storyId === story.id)
            ).map((m) => m.id)
          : []
      )
  )
  const confirmed = useRef(false)
  const available = modules.filter((m) => !m.storyId || m.storyId === story?.id)
  const order = [...ids]
  if (campaign)
    available.sort(
      (a, b) =>
        (ids.has(a.id) ? order.indexOf(a.id) : Infinity) -
        (ids.has(b.id) ? order.indexOf(b.id) : Infinity)
    )
  const duplicate = stories.some((s) => s !== story && s.name === name.trim())
  function option(m: Module) {
    return (
      <button
        key={m.id}
        type="button"
        aria-pressed={ids.has(m.id)}
        onClick={() => {
          const next = new Set(ids)
          if (!next.delete(m.id)) next.add(m.id)
          select(next)
        }}
      >
        <LuBookOpen />
        <strong>{m.title || '未命名模组'}</strong>
        <small>{m.entries.length} 条</small>
        {ids.has(m.id) && <LuCheck />}
      </button>
    )
  }
  const removing = story && available.some((m) => m.storyId === story.id && !ids.has(m.id))
  return (
    <PrepDialog
      width={520}
      title={story ? '管理故事集' : '创建故事集'}
      close={() => (confirmed.current ? save(name.trim(), ids, campaign) : close())}
    >
      {(dismiss) => (
        <form
          className="story-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (!duplicate && name.trim()) {
              confirmed.current = true
              dismiss()
            }
          }}
        >
          <input
            aria-label="故事集名称"
            placeholder="故事集名称"
            maxLength={80}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          <select
            aria-label="故事集类型"
            value={campaign ? 'campaign' : 'collection'}
            onChange={(e) => setCampaign(e.target.value === 'campaign')}
          >
            <option value="collection">独立短篇合集</option>
            <option value="campaign">长篇战役</option>
          </select>
          {campaign && !story?.campaign && (
            <span role="status">战役只同步分类、名称、身份和外貌，各章正文独立。</span>
          )}
          {!campaign && story?.campaign && (
            <span role="alert">切回短篇后，编辑共享条目会覆盖其他模组的正文、目标与披露条件。</span>
          )}
          {duplicate && <span role="alert">已有同名故事集</span>}
          {!!available.length && (
            <>
              <h2>{campaign ? '章节顺序' : '收录模组'}</h2>
              <div className="prep-saved story-options">
                {campaign && (
                  <ChapterOrder
                    chapters={available.filter((x) => ids.has(x.id))}
                    render={option}
                    reorder={(next) => select(new Set(next))}
                  />
                )}
                {available.filter((x) => !campaign || !ids.has(x.id)).map(option)}
              </div>
            </>
          )}
          {removing && <span role="status">移出的模组保留已有条目，并停止同步。</span>}
          <button style={goldBtn} disabled={!name.trim() || duplicate}>
            {story ? '保存' : '创建'}
          </button>
        </form>
      )}
    </PrepDialog>
  )
}
