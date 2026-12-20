import { LuX, LuPlus } from 'react-icons/lu'
import { useState } from 'react'
import { ComboInput } from './StructuredEditors'

export default function TagEditor({
  tags,
  change,
  suggestions = [],
}: {
  tags: string[]
  change: (v: string[]) => void
  suggestions?: string[]
}) {
  const [draft, set] = useState('')
  function add(text: string) {
    const values = text
      .split(/[,，]/)
      .map((v) => v.trim())
      .filter(Boolean)
    if (values.length) change([...new Set([...tags, ...values])])
    set('')
  }
  return (
    <div className="folio-tags-compact">
      <span className="folio-tags-label">标签</span>
      <div className="folio-tag-input-row">
        {suggestions.length ? (
          <ComboInput
            options={suggestions}
            placeholder="选择或输入自定义标签"
            aria-label="标签"
            value={draft}
            onChange={set}
            onCommit={add}
            onBlur={(e) => add(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && ['Enter', ',', '，'].includes(e.key)) {
                e.preventDefault()
                add(draft)
              }
            }}
          />
        ) : (
          <input
            placeholder="添加标签"
            aria-label="标签"
            value={draft}
            onChange={(e) => set(e.target.value)}
            onBlur={(e) => add(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && ['Enter', ',', '，'].includes(e.key)) {
                e.preventDefault()
                add(draft)
              }
            }}
          />
        )}
        <button
          type="button"
          aria-label="添加标签"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => add(draft)}
        >
          <LuPlus />
        </button>
      </div>
      {!!tags.length && (
        <div className="folio-tag-chips">
          {tags.map((t, i) => (
            <button
              key={i}
              type="button"
              aria-label={'移除标签 ' + t}
              onClick={() => change(tags.filter((_, j) => i !== j))}
            >
              {t}
              <LuX />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
