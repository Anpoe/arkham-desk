import { termLabel } from './termMatching'
import { useEffect, useRef, useState } from 'react'
import type { Index, Term } from './DetailText'
import TermBody from './TermBody'
export default function TermDialog({
  choices,
  schemaId,
  index,
  close,
}: {
  choices: Term[]
  schemaId: string
  index: Index
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selection, select] = useState(0)
  const [name, type, id] = choices[selection]
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="term-dialog"
      aria-label={name}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === dialog.current) close()
      }}
    >
      <div style={{ padding: 16, whiteSpace: 'normal' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <strong style={{ fontSize: 18 }}>{name}</strong>
          {choices.length > 1 ? (
            <select
              style={{ minWidth: 0, maxWidth: '60%' }}
              aria-label="同名词条"
              value={selection}
              onChange={(e) => select(Number(e.target.value))}
            >
              {choices.map((term, i) => (
                <option key={term[2]} value={i}>
                  {termLabel(term, index.types[term[1]]?.label)}
                </option>
              ))}
            </select>
          ) : (
            index.types[type]?.label
          )}
          <button
            type="button"
            aria-label="关闭"
            style={{
              marginLeft: 'auto',
              fontSize: 22,
              color: 'inherit',
              background: 'none',
              border: 0,
              cursor: 'pointer',
            }}
            onClick={close}
          >
            ×
          </button>
        </div>
        <TermBody key={id} id={id} schemaId={schemaId} definition={index.types[type]} />
      </div>
    </dialog>
  )
}
