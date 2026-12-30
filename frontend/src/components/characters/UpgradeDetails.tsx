import { useState, type ReactNode } from 'react'
import ContentEntryDetail, { type ContentTypeDefinition } from './ContentEntryDetail'

type Props = {
  schema: string
  types?: Record<string, unknown>
  kind: string
  entries: Record<string, unknown>[]
  className?: string
  children: ReactNode
}

export default function UpgradeDetails({
  schema,
  types,
  kind,
  entries,
  className,
  children,
}: Props) {
  const [open, setOpen] = useState(false)
  const definition = types?.[kind] as ContentTypeDefinition | undefined
  return (
    <details
      className={className}
      onToggle={(event) => {
        if (event.target === event.currentTarget) setOpen(event.currentTarget.open)
      }}
    >
      <summary>{children}</summary>
      {open && (
        <div className="upgrade-detail">
          {entries.map((data, i) => (
            <ContentEntryDetail
              key={i}
              schemaId={schema}
              originType={kind}
              entry={{ data }}
              typeDefinition={definition ?? { fields: { description: { type: 'text' } } }}
            />
          ))}
        </div>
      )}
    </details>
  )
}
