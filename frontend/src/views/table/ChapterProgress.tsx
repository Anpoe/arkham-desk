import { useEffect, useLayoutEffect, useState, useId } from 'react'
import { createPortal } from 'react-dom'
import { LuCheck, LuChevronDown } from 'react-icons/lu'
import useAnchoredMenu from '../../hooks/useAnchoredMenu'
import useMenuKeyboard from '../../hooks/useMenuKeyboard'
import { statusOf } from './campaign'
import type { Module } from './store'

const options = ['未备团', '已备团', '进行中', '已完成'] as const

export default function ChapterProgress({
  chapter,
  change,
}: {
  chapter: Module
  change: (next: (typeof options)[number]) => void
}) {
  const value = statusOf(chapter)
  const [phase, setPhase] = useState<'open' | 'closing' | 'closed'>('closed')
  const visible = phase !== 'closed'
  const open = phase === 'open'
  const id = useId()
  const { triggerRef, panelRef, style } = useAnchoredMenu(visible, { width: 138, gap: 6 })
  function close() {
    setPhase(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'closed' : 'closing')
  }
  const ready = open && style.visibility === 'visible'
  useMenuKeyboard(ready, panelRef, triggerRef, close)
  useEffect(() => {
    if (phase === 'closing') {
      const timer = window.setTimeout(() => setPhase('closed'), 150)
      return () => window.clearTimeout(timer)
    }
    if (!ready) return
    panelRef.current
      ?.querySelector<HTMLElement>('[aria-checked=true]')
      ?.focus({ preventScroll: true })
    function outside(event: Event) {
      const target = event.target as Node
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [phase, ready, panelRef, triggerRef])
  useLayoutEffect(() => {
    if (panelRef.current && triggerRef.current && typeof style.top === 'number') {
      panelRef.current.style.transformOrigin =
        style.top < triggerRef.current.getBoundingClientRect().top ? 'bottom right' : 'top right'
    }
  }, [style.top, triggerRef, panelRef])
  return (
    <>
      <button
        type="button"
        className="chapter-progress"
        ref={triggerRef}
        aria-label={(chapter.title || '未命名章节') + ' 章节状态 · ' + value}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={visible ? id : undefined}
        onClick={() => (open ? close() : setPhase('open'))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setPhase('open')
          }
        }}
      >
        <span data-progress={value}>
          {value}
          <LuChevronDown />
        </span>
      </button>
      {visible &&
        createPortal(
          <div
            id={id}
            className="prep module-actions chapter-menu"
            ref={panelRef}
            role="menu"
            aria-label="章节状态"
            data-closing={!open}
            inert={!open}
            style={style}
          >
            {options.map((next) => (
              <button
                key={next}
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={value === next}
                onClick={() => {
                  close()
                  triggerRef.current?.focus({ preventScroll: true })
                  if (next !== value) change(next)
                }}
              >
                {next}
                {value === next && <LuCheck />}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}
