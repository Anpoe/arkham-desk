import { useEffect, useEffectEvent, useRef } from 'react'
import scrollParent from '../../utils/scrollParent'

export default function useStoryDrop(
  enabled: boolean,
  save: (moduleId: string, storyId: string) => void
) {
  const ref = useRef<HTMLDivElement>(null)
  const drop = useEffectEvent(save)

  useEffect(() => {
    const list = ref.current
    if (!enabled || !list) return
    const listeners = new AbortController()
    const { signal } = listeners
    let cancel: (() => void) | undefined
    let held = false

    const press = (start: PointerEvent) => {
      if (!start.isPrimary || start.button !== 0) return
      held = false
      const row = (start.target as Element).closest<HTMLElement>('[data-module-id]')
      if (!row) return
      const gesture = new AbortController()
      const options = { signal: gesture.signal }
      const { pointerId } = start
      let target: HTMLElement | null = null
      let frame = 0
      let point = start
      const scroller = scrollParent(list)
      const stories = list.querySelectorAll('[data-story-id]')

      const storyAt = (e: PointerEvent) => {
        const hit = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest<HTMLElement>('[data-story-id]')
        return hit && list.contains(hit) ? hit : null
      }

      // Scroll at the edges so the stories above a long list remain reachable.
      function track() {
        frame = 0
        const next = storyAt(point)
        if (target !== next) {
          target?.classList.remove('story-drop')
          target = next
          target?.classList.add('story-drop')
        }
        const bounds = scroller?.getBoundingClientRect()
        const area = scroller ?? document.scrollingElement
        if (!area) return
        const before = area.scrollTop
        const top = bounds?.top ?? 0
        const bottom = bounds?.bottom ?? window.innerHeight
        if (point.clientY < top + 36 && stories[0].getBoundingClientRect().top < top)
          area.scrollTop -= 8
        else if (
          point.clientY > bottom - 36 &&
          stories[stories.length - 1].getBoundingClientRect().bottom > bottom
        )
          area.scrollTop += 8
        if (area.scrollTop !== before) frame = requestAnimationFrame(track)
      }

      const timer = window.setTimeout(() => {
        held = true
        row.setPointerCapture?.(pointerId)
        row.classList.add('module-held')
        list.classList.add('story-dragging')
      }, 500)

      const stop = () => {
        gesture.abort()
        clearTimeout(timer)
        cancelAnimationFrame(frame)
        target?.classList.remove('story-drop')
        row.classList.remove('module-held')
        list.classList.remove('story-dragging')
        cancel = undefined
      }
      cancel = stop
      const move = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return
        if (!held) {
          if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 10) stop()
          return
        }
        point = e
        if (!frame) frame = requestAnimationFrame(track)
      }
      const release = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return
        const story = held && storyAt(e)
        stop()
        if (story) drop(row.dataset.moduleId!, story.dataset.storyId!)
      }
      const escape = (e: KeyboardEvent) => {
        if (e.key === 'Escape') stop()
      }
      window.addEventListener('pointermove', move, options)
      window.addEventListener('pointerup', release, options)
      window.addEventListener('pointercancel', stop, options)
      window.addEventListener('pointerdown', stop, { ...options, capture: true })
      window.addEventListener('blur', stop, options)
      window.addEventListener('keydown', escape, options)
    }

    // Keep normal touch scrolling until the hold wins the gesture.
    const touchMove = (e: TouchEvent) => {
      if (held && cancel && e.cancelable) e.preventDefault()
    }
    const contextMenu = (e: MouseEvent) => {
      if (cancel) e.preventDefault()
    }
    const click = (e: MouseEvent) => {
      if (!held || !e.detail) return
      e.preventDefault()
      e.stopPropagation()
    }
    list.addEventListener('pointerdown', press, { signal })
    list.addEventListener('touchmove', touchMove, { passive: false, signal })
    list.addEventListener('contextmenu', contextMenu, { signal })
    list.addEventListener('click', click, { capture: true, signal })
    return () => {
      cancel?.()
      listeners.abort()
    }
  }, [enabled])
  return ref
}
