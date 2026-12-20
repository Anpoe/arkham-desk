import { useRef, useState } from 'react'
import type { Entry } from './store'
export function MentionTextarea({
  entries = [],
  currentId,
  value,
  onChange,
  onPickEntry,
  ...props
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  entries?: Entry[]
  currentId?: string
  value: string
  onChange: (value: string) => void
  onPickEntry?: (entry: Entry) => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(null)
  const [active, setActive] = useState(0)

  const candidates = mention
    ? entries
        .filter((e) => {
          if (e.id === currentId) return false
          const q = mention.query.trim().toLowerCase()
          if (!q) return true
          return e.name.toLowerCase().includes(q) || e.kind.toLowerCase().includes(q)
        })
        .slice(0, 8)
    : []

  function updateMention(text: string, caret: number | null) {
    if (caret == null) {
      setMention(null)
      return
    }
    const before = text.slice(0, caret)
    const m = before.match(/@([^\s@\n]{0,20})$/)
    if (m) {
      setMention({ start: caret - m[0].length, end: caret, query: m[1] })
      setActive(0)
    } else {
      setMention(null)
    }
  }

  function pick(target: Entry) {
    if (!mention) return
    const next = value.slice(0, mention.start) + target.name + value.slice(mention.end)
    const pos = mention.start + target.name.length
    onChange(next)
    onPickEntry?.(target)
    setMention(null)
    requestAnimationFrame(() => {
      ref.current?.focus()
      ref.current?.setSelectionRange(pos, pos)
    })
  }

  return (
    <div className="folio-mention-wrap">
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          updateMention(e.target.value, e.target.selectionStart)
        }}
        onClick={(e) => updateMention(value, (e.target as HTMLTextAreaElement).selectionStart)}
        onBlur={() => setTimeout(() => setMention(null), 120)}
        onKeyDown={(e) => {
          if (!mention || !candidates.length) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((i) => (i + 1) % candidates.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => (i - 1 + candidates.length) % candidates.length)
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault()
            pick(candidates[active] ?? candidates[0])
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setMention(null)
          }
        }}
        {...props}
      />
      {mention && candidates.length > 0 && (
        <ul className="folio-mention-menu fade-in" role="listbox" aria-label="引用词条">
          {candidates.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={i === active ? 'active' : undefined}
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick(c)
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="record-kind">{c.kind}</span>
                <span>{c.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
