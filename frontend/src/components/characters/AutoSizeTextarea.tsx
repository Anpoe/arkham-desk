import { useLayoutEffect, useRef } from 'react'
import type { TextareaHTMLAttributes } from 'react'

export default function AutoSizeTextarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const fit = () => {
      if (!element.clientWidth) return
      element.style.boxSizing = 'border-box'
      element.style.height = 'auto'
      element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`
    }
    fit()
    let active = true
    document.fonts?.ready.then(() => { if (active) fit() })
    let width = element.clientWidth
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (width !== element.clientWidth) {
        width = element.clientWidth
        fit()
      }
    })
    observer?.observe(element)
    return () => {
      active = false
      observer?.disconnect()
    }
  }, [props.value])
  return <textarea {...props} ref={ref} rows={1} style={{ ...props.style, resize: 'none', overflowY: 'hidden' }} />
}
