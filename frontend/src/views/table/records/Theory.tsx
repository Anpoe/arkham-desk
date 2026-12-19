import type { ReactNode } from 'react'
import { LuArrowLeftRight } from 'react-icons/lu'
import type { Entry } from '../store'

export function Theory({
  text,
  entries,
  render,
}: {
  text: string
  entries: Entry[]
  render?: (v: string) => ReactNode
}) {
  const cut = text.indexOf('\n')
  const first = text.slice(0, cut)
  const linked = cut > 0 && (first.includes(' ↔ ') || entries.some((e) => e.name === first))
  const content = linked ? text.slice(cut + 1) : text
  return (
    <span className="record-theory">
      {linked && (
        <span className="record-trigger">
          {first.split(' ↔ ').map((v, i) => (
            <span className="record-node" key={i}>
              {i > 0 && <LuArrowLeftRight aria-label="关联" />}
              <span className="record-kind">{render ? render(v) : v}</span>
            </span>
          ))}
        </span>
      )}
      <span>{render ? render(content) : content}</span>
    </span>
  )
}
