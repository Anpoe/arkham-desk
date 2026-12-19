import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LuCheck, LuPencil } from 'react-icons/lu'
import type { LayoutNode } from './LayoutRenderer'

interface Props {
  nodes: LayoutNode[]
  values: Record<string, unknown>
  editable: boolean
  render: (nodes: LayoutNode[]) => ReactNode
}

export default function SpellSlots({ nodes, values, editable, render }: Props) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const edit = editable && editing
  const heading = nodes.find((node) => node.tag === 'h3')
  const rows = nodes.filter((node) => node !== heading)
  function compact(node: LayoutNode): LayoutNode[] {
    const classes = node.attrs?.class?.split(/\s+/) || []
    if (node.tag === 'p' || classes.includes('head')) return []
    const count = node.children?.find((child) => child.tag === 'g-pips')?.attrs?.count
    if (count && Number(values[count] ?? 0) <= 0) return []
    if (node.tag === 'g-field' && node.attrs?.name?.endsWith('_total')) {
      return []
    }
    if (!node.children) return [node]
    const children = node.children.flatMap(compact)
    return classes.includes('slots') && !children.length ? [] : [{ ...node, children }]
  }

  const action = t(edit ? 'common.done' : 'common.edit')
  return (
    <>
      <div className="slot-heading">
        <strong>{render(heading?.children ?? [])}</strong>
        {editable && (
          <button
            type="button"
            aria-label={action}
            title={action}
            aria-expanded={edit}
            onClick={() => setEditing(!edit)}
          >
            {edit ? <LuCheck size={17} /> : <LuPencil size={15} />}
          </button>
        )}
      </div>
      {render(edit ? rows : rows.flatMap(compact))}
    </>
  )
}
