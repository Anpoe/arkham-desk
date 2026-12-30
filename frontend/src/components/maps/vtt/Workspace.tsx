import { useId, useState, type ReactNode } from 'react'
import { LuChevronDown, LuChevronUp } from 'react-icons/lu'
import './workspace.css'

export default function Workspace({
  label,
  children,
  expanded = false,
}: {
  label: string
  children: [ReactNode, ReactNode]
  expanded?: boolean
}) {
  const [open, toggle] = useState(expanded)
  const id = useId()
  const Icon = open ? LuChevronDown : LuChevronUp
  return (
    <div className="vtt-area">
      <div className="vtt-split" data-open={open}>
        {children[0]}
        <button
          type="button"
          className="vtt-disclosure"
          aria-controls={id}
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          <Icon size={16} aria-hidden="true" />
          {label}
        </button>
        <div id={id} className="vtt-properties">
          {children[1]}
        </div>
      </div>
    </div>
  )
}
