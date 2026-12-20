import { useRef, useState } from 'react'
import { LuBookOpen, LuCheck, LuChevronRight } from 'react-icons/lu'
import { goldBtn } from '../../components/characters/characterStyles'
import PrepDialog from './PrepDialog'
import type { Module } from './store'
import type { Choice, Story } from './story'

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
  save: (name: string, ids: Set<string>) => void
}) {
  const [name, rename] = useState(story?.name ?? '')
  const [ids, select] = useState(
    () => new Set(modules.filter((m) => story && m.storyId === story.id).map((m) => m.id))
  )
  const confirmed = useRef(false)
  const available = modules.filter((m) => !m.storyId || m.storyId === story?.id)
  const duplicate = stories.some((s) => s !== story && s.name === name.trim())
  const removing = story && available.some((m) => m.storyId === story.id && !ids.has(m.id))
  return (
    <PrepDialog
      width={520}
      title={story ? '管理故事集' : '创建故事集'}
      close={() => (confirmed.current ? save(name.trim(), ids) : close())}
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
          {duplicate && <span role="alert">已有同名故事集</span>}
          {!!available.length && (
            <>
              <h2>收录模组</h2>
              <div className="prep-saved story-options">
                {available.map((m) => (
                  <button
                    type="button"
                    key={m.id}
                    aria-pressed={ids.has(m.id)}
                    onClick={() => {
                      const next = new Set(ids)
                      if (ids.has(m.id)) next.delete(m.id)
                      else next.add(m.id)
                      select(next)
                    }}
                  >
                    <LuBookOpen />
                    <strong>{m.title || '未命名模组'}</strong>
                    <small>{m.entries.length} 条</small>
                    {ids.has(m.id) && <LuCheck />}
                  </button>
                ))}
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

export function StoryPicker({
  choices,
  link,
  close,
  choose,
}: {
  choices: Choice[]
  link: boolean
  close: () => void
  choose: (choice: Choice) => void
}) {
  const [query, search] = useState('')
  const [kind, filter] = useState('')
  const selected = useRef<Choice | null>(null)
  const results = choices.filter(
    ({ entry, title }) =>
      (!kind || entry.kind === kind) &&
      (entry.name + title).toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <PrepDialog
      width={600}
      title={link ? '从故事集关联' : '引用故事集条目'}
      close={() => (selected.current ? choose(selected.current) : close())}
    >
      {(dismiss) => (
        <div className="story-form">
          <div className="row">
            <input
              aria-label="搜索故事集条目"
              placeholder="搜索条目或模组"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label="故事集条目分类"
              value={kind}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="">全部分类</option>
              {[...new Set(choices.map((c) => c.entry.kind))].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </div>
          <small>引用后，修改条目内容会同步到故事集内使用它的模组。</small>
          <div className="prep-saved story-options">
            {results.map((c) => (
              <button
                key={c.key}
                onClick={() => {
                  selected.current = c
                  dismiss()
                }}
              >
                <small>{c.entry.kind}</small>
                <strong>{c.entry.name || '未命名'}</strong>
                <span title={c.title}>{c.title}</span>
                <LuChevronRight />
              </button>
            ))}
            {!results.length && (
              <div className="prep-empty">
                {choices.length ? '无匹配条目' : '其他模组暂无可引用条目'}
              </div>
            )}
          </div>
        </div>
      )}
    </PrepDialog>
  )
}
