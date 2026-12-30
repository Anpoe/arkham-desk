import { useId, useRef, useState } from 'react'
import { LuEllipsis } from 'react-icons/lu'
import type { Attachment } from './moduleResources'
import type { Module } from './store'

export default function MediaOptions({
  item,
  module,
  save,
  disabled,
}: {
  item: Attachment
  module: Module
  disabled: boolean
  save: (change: Partial<Attachment>) => void
}) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [opened, setOpened] = useState(false)
  const [title, rename] = useState(item.title)
  const [entryId, link] = useState(item.entryId ?? '')
  const [visible, share] = useState(!!item.public)
  function place() {
    const el = panel.current!
    const box = trigger.current!.getBoundingClientRect()
    const up = box.bottom + 300 > innerHeight && box.top > innerHeight - box.bottom
    el.style.left = Math.max(10, Math.min(innerWidth - 310, box.right - 300)) + 'px'
    el.style.top = up ? 'auto' : box.bottom + 4 + 'px'
    el.style.bottom = up ? innerHeight - box.top + 4 + 'px' : 'auto'
    el.style.maxHeight = Math.max(110, (up ? box.top : innerHeight - box.bottom) - 16) + 'px'
    el.style.transformOrigin = up ? 'bottom right' : 'top right'
  }
  function close() {
    panel.current?.hidePopover?.()
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <>
      <button
        type="button"
        className="asset-options"
        ref={trigger}
        popoverTarget={id}
        title="重命名与关联条目"
        aria-label={'更多操作：' + item.title}
        disabled={disabled}
        onClick={() => {
          setOpened(true)
          rename(item.title)
          link(item.entryId ?? '')
          share(!!item.public)
          place()
        }}
      >
        <LuEllipsis />
      </button>
      <div
        id={id}
        ref={panel}
        popover="auto"
        className="asset-options-panel"
        role="group"
        aria-label="素材设置"
        onToggle={(e) => {
          setOpened(e.newState === 'open')
          if (e.newState === 'open') {
            place()
            panel.current?.querySelector('input')?.focus({ preventScroll: true })
          }
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (!title.trim()) return
            save({
              title: title.trim(),
              ...(item.title !== title.trim() ? { manualTitle: true } : {}),
              entryId: entryId || undefined,
              ...(item.entryId && !entryId
                ? { unlinked: true }
                : entryId
                  ? { unlinked: undefined }
                  : {}),
              public: visible,
            })
            close()
          }}
        >
          <label>
            重命名
            <input
              aria-label="素材名称"
              required
              maxLength={200}
              value={title}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <label>
            关联条目
            <select
              value={entryId}
              onChange={(e) => {
                link(e.target.value)
                share(false)
              }}
            >
              <option value="">未关联</option>
              {opened &&
                module.entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.kind} · {e.name}
                  </option>
                ))}
            </select>
          </label>
          <label title="允许在跑团时自动展示" className="asset-share">
            <input type="checkbox" checked={visible} onChange={(e) => share(e.target.checked)} />
            玩家可见
          </label>
          <footer>
            <button type="button" onClick={close}>
              取消
            </button>
            <button type="submit" disabled={!title.trim()}>
              保存
            </button>
          </footer>
        </form>
      </div>
    </>
  )
}
