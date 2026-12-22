import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LuChevronDown } from 'react-icons/lu'

// Count rendered lines, including wrapped headings and paragraph gaps.
function excerptHeight(content: HTMLElement) {
  const body = content.querySelector<HTMLElement>('.wiki-markdown')
  if (!body || !content.offsetHeight) return 0
  const top = content.getBoundingClientRect().top
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let lines = 0
  let bottom = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim() || node.parentElement?.closest('.sr-only,svg')) continue
    range.selectNodeContents(node)
    for (const rect of Array.from(range.getClientRects())) {
      if (!rect.width || !rect.height) continue
      if (rect.top >= bottom - 2 && ++lines > 5) return Math.ceil((bottom + rect.top) / 2 - top)
      bottom = Math.max(bottom, rect.bottom)
    }
  }
  return 0
}

export default function JournalExcerpt({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const inner = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const content = inner.current!
    const measure = () => {
      if (!content.offsetHeight) return
      const limit = excerptHeight(content)
      // Apply the cutoff before the first paint when a closed group becomes visible.
      const box = content.parentElement!
      box.removeAttribute('data-animate')
      box.style.setProperty('--excerpt-height', limit ? limit + 'px' : 'auto')
      setLong(!!limit)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    return () => observer.disconnect()
  }, [children])
  return (
    <>
      <div
        id={id}
        className="journal-excerpt"
        data-open={open}
        onFocusCapture={(e) => {
          if (
            long &&
            !open &&
            e.target.getBoundingClientRect().bottom > e.currentTarget.getBoundingClientRect().bottom
          )
            setOpen(true)
        }}
      >
        <div ref={inner} className="journal-excerpt-content">
          {children}
        </div>
      </div>
      {long && (
        <button
          className="journal-excerpt-toggle"
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={(e) => {
            const entry = e.currentTarget.closest('article')
            if (open && entry && entry.getBoundingClientRect().top < 0)
              entry.scrollIntoView({ block: 'start' })
            inner.current?.parentElement?.setAttribute('data-animate', '')
            setOpen(!open)
          }}
        >
          {t(open ? 'adventureLog.showBrief' : 'adventureLog.showFull')}
          <LuChevronDown size={14} aria-hidden="true" />
        </button>
      )}
    </>
  )
}
