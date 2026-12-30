import { useState } from 'react'
import { createPortal } from 'react-dom'
import CharacterDialog from '../../components/characters/CharacterDialog'
import { Picker } from './RollPicker'
import { LuCopy } from 'react-icons/lu'
export function CopyTable({
  change,
  hasContent,
}: {
  change: (text: string) => void
  hasContent: boolean
}) {
  const [open, show] = useState(false)
  return (
    <>
      <button
        type="button"
        title="从通用表复制"
        aria-label="从通用表复制"
        onClick={() => show(true)}
      >
        <LuCopy />
        <span className="rt-copy">从通用表复制</span>
      </button>
      {open &&
        createPortal(
          <CharacterDialog title="复制通用表" maxWidth={540} onClose={() => show(false)}>
            {(close) => (
              <Picker
                copy={(sheet) => {
                  if (!hasContent || confirm('将替换当前表格正文，保留本条目名称和关联。')) {
                    change(sheet.text)
                    close()
                  }
                }}
              />
            )}
          </CharacterDialog>,
          document.body
        )}
    </>
  )
}
