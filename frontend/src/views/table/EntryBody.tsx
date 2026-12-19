import { useState } from 'react'
import { LuFileText } from 'react-icons/lu'
import { RecordText } from './records'
export default function EntryBody({
  text,
  change,
}: {
  text: string
  change: (text: string) => void
}) {
  const [preview, set] = useState(false)
  return (
    <div className="folio-body">
      <div className="folio-bar">
        <LuFileText />
        条目内容
        <button aria-pressed={preview} onClick={() => set(!preview)}>
          {preview ? '编辑正文' : '预览正文'}
        </button>
      </div>
      {preview ? (
        <div className="record-fact fade-in">
          <RecordText text={text || '暂无内容'} />
        </div>
      ) : (
        <textarea
          className="fade-in"
          aria-label="条目内容"
          placeholder="记录细节、触发条件和关联线索…"
          value={text}
          rows={7}
          onChange={(e) => change(e.target.value)}
        />
      )}
    </div>
  )
}
