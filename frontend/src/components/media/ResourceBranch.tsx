import { useEffect, useState, type ReactNode } from 'react'

// Keep closing rows just long enough for the height transition. Closed
// branches do not mount links or menus for thousands of descendants.
export default function ResourceBranch({
  open,
  children,
}: {
  open: boolean
  children: () => ReactNode
}) {
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    if (!mounted) return
    const timer = setTimeout(
      () => setMounted(false),
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200
    )
    return () => clearTimeout(timer)
  }, [open, mounted])
  return (
    <div className="resource-children" data-open={open} inert={!open}>
      <div>{(open || mounted) && children()}</div>
    </div>
  )
}
