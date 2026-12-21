import { createContext, useContext } from 'react'
import type { Components } from 'react-markdown'
type Editing = { lines: string[]; lineOffset: number; change: (s: string) => void }
export const EditingContext = createContext<Editing | null>(null)

export const Task: NonNullable<Components['input']> = ({ node, checked, ...props }) => {
  const editing = useContext(EditingContext)
  if (!editing) return <input {...props} checked={checked} disabled />
  const { lines, lineOffset, change } = editing
  const i = Number(node?.properties.dataTaskLine) + lineOffset - 1
  const row = lines[i]
  const match = row?.match(/^([\s>]*(?:[-+*]|\d+[.)])\s+\[)([ xX])\]/)
  if (!match || (match[2] !== ' ') !== !!checked)
    return <input {...props} checked={checked} disabled />
  return (
    <input
      {...props}
      aria-label={row.slice(match[0].length).trim() || 'Task'}
      checked={checked}
      disabled={false}
      onChange={(e) => {
        const next = lines.slice()
        next[i] = match[1] + (e.target.checked ? 'x' : ' ') + row.slice(match[1].length + 1)
        change(next.join('\n'))
      }}
    />
  )
}
