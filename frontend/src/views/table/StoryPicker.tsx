import { useRef, useState } from 'react'
import { LuChevronRight } from 'react-icons/lu'
import PrepDialog from './PrepDialog'
import type { Choice } from './story'
export function StoryPicker({
  campaign,
  choices,
  link,
  close,
  choose,
}: {
  choices: Choice[]
  campaign?: boolean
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
          <small>
            {campaign
              ? '引用后只同步分类、名称、身份和外貌。正文与进度各章独立。'
              : '引用后，修改条目内容会同步到故事集内使用它的模组。'}
          </small>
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
