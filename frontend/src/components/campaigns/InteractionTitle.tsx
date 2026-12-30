import { useState, type ReactNode } from 'react'
import TableArt from '../../views/table/TableArt'
import { assetSrc } from '../../views/table/sceneReading'
import type { Attachment } from '../../views/table/moduleResources'

// Only use the subject's own attachment. Unrelated scene art can suggest the wrong identity.
export default function InteractionTitle({
  icon,
  title,
  name,
  photo,
  quantity,
}: {
  icon: ReactNode
  title: string
  name?: string
  photo?: Attachment
  quantity?: number
}) {
  const [failed, fail] = useState('')
  return (
    <span className="event-mast">
      {name && (
        <span className="event-art" aria-hidden="true">
          {photo && failed !== photo.id ? (
            <img src={assetSrc(photo)} alt="" onError={() => fail(photo.id)} />
          ) : (
            <TableArt />
          )}
        </span>
      )}
      <span className="event-head" aria-live="polite">
        <span>
          {icon}
          {title}
        </span>
        {name && (
          <strong title={name}>
            {name}
            {quantity != null && quantity > 0 && <small> × {quantity}</small>}
          </strong>
        )}
      </span>
    </span>
  )
}
