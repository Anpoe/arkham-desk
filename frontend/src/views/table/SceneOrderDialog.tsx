import { useRef, useState } from 'react'
import { LuArrowUp, LuArrowDown } from 'react-icons/lu'
import CharacterDialog from '../../components/characters/CharacterDialog'
import { goldBtn, ghostBtn, iconBtn } from '../../components/characters/characterStyles'

type Scene = { id: string; name: string }

export default function SceneOrderDialog({
  scenes,
  dismiss,
  apply,
}: {
  scenes: Scene[]
  dismiss: () => void
  apply: (ids: string[]) => void
}) {
  const [order, setOrder] = useState(() => scenes.map((s) => s.id))
  const approved = useRef(false)
  const [status, announce] = useState('')
  const move = (i: number, delta: number, trigger: HTMLButtonElement) => {
    const j = i + delta
    if (j < 0 || j >= order.length) return
    const next = [...order]
    next.splice(j, 0, ...next.splice(i, 1))
    setOrder(next)
    announce(
      `${scenes.find((s) => s.id === order[i])?.name}，第 ${j + 1} 项，共 ${order.length} 项`
    )
    requestAnimationFrame(() => {
      if (
        trigger.isConnected &&
        (document.activeElement === document.body || trigger === document.activeElement)
      ) {
        trigger.focus()
        trigger.scrollIntoView({ block: 'nearest' })
      }
    })
  }
  return (
    <CharacterDialog
      title="调整场景顺序"
      maxWidth={460}
      onClose={() => (approved.current ? apply(order) : dismiss())}
    >
      {(close) => (
        <>
          <span role="status" className="sr-only">
            {status}
          </span>
          {order.map((id, i) => {
            const name = scenes.find((s) => s.id === id)!.name
            return (
              <div
                key={id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '5px 0',
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <span style={{ flex: 1, overflowWrap: 'anywhere' }}>
                  {i + 1}. {name}
                </span>
                {[-1, 1].map((d) => {
                  const Icon = d < 0 ? LuArrowUp : LuArrowDown
                  const label = (d < 0 ? '上移' : '下移') + name
                  const disabled = i + d < 0 || i + d >= order.length
                  return (
                    <button
                      key={d}
                      type="button"
                      style={{ ...iconBtn, width: 36, height: 36, opacity: disabled ? 0.45 : 1 }}
                      aria-label={label}
                      title={label}
                      aria-disabled={disabled}
                      onClick={(e) => move(i, d, e.currentTarget)}
                    >
                      <Icon size={16} />
                    </button>
                  )
                })}
              </div>
            )
          })}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="button" style={ghostBtn} onClick={close}>
              取消
            </button>
            <button
              type="button"
              style={goldBtn}
              disabled={order.every((id, i) => scenes[i].id === id)}
              onClick={() => {
                approved.current = true
                close()
              }}
            >
              应用顺序
            </button>
          </div>
        </>
      )}
    </CharacterDialog>
  )
}
