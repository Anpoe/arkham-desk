import { useId, useState, type ReactNode } from 'react'
import { LuChevronDown } from 'react-icons/lu'

export default function StatGroup({
  title,
  count,
  children,
  primary = false,
}: {
  title: string
  count: number
  children: ReactNode
  primary?: boolean
}) {
  const [expanded, set] = useState(primary || count > 0)
  const id = useId()
  return (
    <div className="stat-group">
      <button
        type="button"
        aria-controls={id}
        aria-expanded={expanded}
        onClick={() => set(!expanded)}
      >
        {title}
        <small>{count ? count + ' 项' : '未填写'}</small>
        <LuChevronDown />
      </button>
      <div id={id} inert={!expanded} className="stat-slide">
        <div>
          <div className="stat-inner">{children}</div>
        </div>
      </div>
    </div>
  )
}
