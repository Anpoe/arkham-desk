import { useRef, useState } from 'react'
import { LuChevronDown } from 'react-icons/lu'
export function ComboInput({
  options,
  value,
  onChange,
  onCommit,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  options: readonly string[]
  value: string
  onChange: (value: string) => void
  onCommit?: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const q = value.trim().toLowerCase()
  const filtered = q ? options.filter((o) => o.toLowerCase().includes(q)) : [...options]
  const list = filtered.length ? filtered : [...options]

  function choose(option: string) {
    onChange(option)
    onCommit?.(option)
    setOpen(false)
  }

  return (
    <div className="folio-combo" ref={wrapRef}>
      <input
        value={value}
        autoComplete="off"
        onFocus={() => {
          setOpen(true)
          setActive(0)
        }}
        onBlur={(e) => {
          setTimeout(() => setOpen(false), 120)
          props.onBlur?.(e)
        }}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (open && list.length) {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((i) => (i + 1) % list.length)
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => (i - 1 + list.length) % list.length)
              return
            }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && list[active]) {
              if (!onCommit) {
                e.preventDefault()
                choose(list[active])
                return
              }
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              setOpen(false)
              return
            }
          }
          props.onKeyDown?.(e)
        }}
        {...props}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="展开选项"
        className="folio-combo-caret"
        onMouseDown={(e) => {
          e.preventDefault()
          setOpen((v) => !v)
        }}
      >
        <LuChevronDown />
      </button>
      {open && list.length > 0 && (
        <ul className="folio-mention-menu fade-in" role="listbox">
          {list.map((opt, i) => (
            <li key={opt} role="option" aria-selected={opt === value}>
              <button
                type="button"
                className={i === active || opt === value ? 'active' : undefined}
                onMouseDown={(e) => {
                  e.preventDefault()
                  choose(opt)
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span>{opt}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
