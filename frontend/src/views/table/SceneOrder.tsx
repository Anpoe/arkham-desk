import { useState } from 'react'
import SceneOrderDialog from './SceneOrderDialog'

type Scene = { id: string; name: string }

export default function SceneOrder({
  scenes,
  apply,
}: {
  scenes: Scene[]
  apply: (ids: string[]) => void
}) {
  const [open, show] = useState(false)
  return (
    <>
      <button
        type="button"
        className="scene-rail-btn"
        style={{ width: 'auto', marginLeft: 'auto' }}
        onClick={() => show(true)}
      >
        调整顺序
      </button>
      {open && (
        <SceneOrderDialog
          key={JSON.stringify(scenes.map((s) => s.id))}
          scenes={scenes}
          dismiss={() => show(false)}
          apply={(ids) => {
            show(false)
            apply(ids)
          }}
        />
      )}
    </>
  )
}
