import { useState } from 'react'
import api, { type Schema } from '../../api'
import CharacterDialog from '../characters/CharacterDialog'
import { cancelBtn, submitBtn } from './campaignEditorShared'

export function MissingBooks({
  data,
  refresh,
}: {
  data: Schema<'PlayView'>
  refresh: () => Promise<void>
}) {
  const [ask, setAsk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function repair(book?: Schema<'Missing'>) {
    if (busy) return
    setBusy(true)
    setError(false)
    const req = { actor: data.actor, generation: data.generation, request_id: crypto.randomUUID() }
    try {
      const path = '/campaigns/' + data.campaign_id + '/hosting/'
      if (book)
        await api.post(path + 'origins', {
          ...req,
          kind: 'book',
          source_id: book.source_id,
          digest: book.digest,
          page: book.page,
        })
      else await api.post(path + 'blank', { ...req, revision: data.revision, confirm_blank: true })
    } catch {
      setError(true)
    } finally {
      await refresh()
      setBusy(false)
    }
  }
  return (
    <>
      <strong>首场还缺 {data.missing_books?.length} 本书</strong>
      {data.missing_books?.map((book) => (
        <div className="hosting-actions" key={book.source_id}>
          <span style={{ overflowWrap: 'anywhere' }}>
            {book.title || '请核对原件'} · {book.source_id.slice(0, 8)} · 第 {book.page} 页
          </span>
          {book.title && (
            <button style={submitBtn} disabled={busy} onClick={() => void repair(book)}>
              补上本书 · 仅本人
            </button>
          )}
        </div>
      ))}
      {error && <div role="alert">未确认，请核对原件与现有分享。</div>}
      <div className="hosting-actions">
        <button style={cancelBtn} disabled={busy} onClick={() => void refresh()}>
          重新核对
        </button>
        <button style={cancelBtn} disabled={busy} onClick={() => setAsk(true)}>
          改为空白主持
        </button>
      </div>
      {ask && (
        <CharacterDialog title="改为空白主持" onClose={() => setAsk(false)}>
          {(close) => (
            <>
              <p>首场不再要求补齐原书。保留已有资料，不会自动开场。</p>
              <div className="hosting-actions">
                <button style={cancelBtn} onClick={close}>
                  取消
                </button>
                <button
                  style={submitBtn}
                  disabled={busy}
                  onClick={() => {
                    close()
                    void repair()
                  }}
                >
                  确认改为空白主持
                </button>
              </div>
            </>
          )}
        </CharacterDialog>
      )}
    </>
  )
}
