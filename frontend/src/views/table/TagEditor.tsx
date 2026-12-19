import { LuX, LuPlus } from 'react-icons/lu'
import { useState } from 'react'
export default function TagEditor({
  tags,
  change,
}: {
  tags: string[]
  change: (v: string[]) => void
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
    <div className="folio-wide folio-tags">
      <span>标签</span>
      {tags.map((t, i) => (
        <button
          key={i}
          aria-label={'移除标签 ' + t}
          onClick={() => change(tags.filter((_, j) => i !== j))}
        >
          {t}
          <LuX />
        </button>
      ))}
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
      <button
        aria-label="添加标签"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => add(draft)}
      >
        <LuPlus />
      </button>
    </div>
  )
}
