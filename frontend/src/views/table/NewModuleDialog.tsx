import { useRef, useState } from 'react'
import { goldBtn, disabledBtn } from '../../components/characters/characterStyles'
import PrepDialog from './PrepDialog'
export default function NewModuleDialog({
  close,
  initial,
}: {
  initial?: string
  close: (title: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const submitted = useRef('')
  const [name, setName] = useState(initial ?? '')
  return (
    <PrepDialog
      title={initial === undefined ? '新建模组' : '重命名模组'}
      width={420}
      initialFocusRef={input}
      close={() => close(submitted.current)}
    >
      {(dismiss) => (
        <form
          className="story-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (!name.trim()) return
            submitted.current = name.trim()
            dismiss()
          }}
        >
          <input
            ref={input}
            aria-label="模组名称"
            placeholder="模组名称"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button style={name.trim() ? goldBtn : disabledBtn} disabled={!name.trim()}>
            {initial === undefined ? '创建' : '保存'}
          </button>
        </form>
      )}
    </PrepDialog>
  )
}
