import { useId, useState, type ReactNode } from 'react'
import type { IconType } from 'react-icons'
import { LuChevronRight } from 'react-icons/lu'

export default function TeamSection({
  icon: Icon,
  label,
  count,
  children,
}: {
  icon: IconType
  label: string
  count: number
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <div className="team-section">
      <button
        className="team-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Icon size={16} />
        {label}
        <span className="team-count">{count}</span>
        <LuChevronRight size={15} className="team-chevron" />
      </button>
      <div className="team-fold" id={id} inert={!open}>
        <div>{children}</div>
      </div>
    </div>
  )
}
