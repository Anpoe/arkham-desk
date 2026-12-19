import { createContext, useContext, useEffect, useRef, useState } from 'react'
import api from '../../api/client'

export type PdfRef = { id?: string; path: string; title?: string; pages?: number }
export const PdfBinding = createContext<{
  bind: (doc: string | undefined, pdf?: PdfRef) => void
  directory: string
} | null>(null)

export function findPdfs(params: { path?: string; query?: string }, signal?: AbortSignal) {
  return api.post('/table/media/pdfs', params, { signal }) as Promise<PdfRef[]>
}

export function BindPdf({
  doc,
  bound,
  close,
}: {
  doc?: string
  bound?: PdfRef
  close: () => void
}) {
  const context = useContext(PdfBinding)!
  const [query, search] = useState('')
  const [items, list] = useState<PdfRef[]>()
  const [error, fail] = useState('')
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    list(undefined)
    const timer = setTimeout(() => {
      findPdfs({ query }, c.signal)
        .then((rows) => {
          if (!c.signal.aborted) list(rows)
        })
        .catch(() => {
          if (!c.signal.aborted) fail('无法读取资料库')
        })
    }, 200)
    return () => {
      clearTimeout(timer)
      c.abort()
    }
  }, [query])
  function choose(pdf?: PdfRef) {
    if (!active.current) return
    context.bind(doc, pdf)
    close()
  }
  async function upload(file: File) {
    if (!/\.pdf$/i.test(file.name)) return fail('请选择 PDF 文件')
    if (!confirm('将 PDF 保存到共享资料库并关联到此原文？不会替换文字或笔记。')) return
    setBusy(true)
    fail('')
    try {
      const saved = (await api.upload('/files/upload', file, {
        destination: 'books',
        relative_dir: context.directory,
        on_conflict: 'rename',
      })) as { path: string }
      const ref = { path: saved.path, title: file.name }
      try {
        await api.post('/rescan', { scope: 'books/' + context.directory, metadata_mode: 'new' })
        choose((await findPdfs({ path: saved.path }))[0] ?? ref)
      } catch {
        choose(ref)
      }
    } catch {
      fail('PDF 保存失败，请检查文件和资料库权限。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset className="note-source pdf-chooser" disabled={busy}>
      <input
        type="search"
        aria-label="搜索资料库 PDF"
        placeholder="搜索资料库 PDF"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="pdf-choices">
        {items?.map((item) => (
          <button key={item.id} type="button" title={item.path} onClick={() => choose(item)}>
            {item.title} · {item.pages || '?'} 页<span>{item.path}</span>
          </button>
        ))}
        {!error && (!items ? '正在查找…' : !items.length && '没有匹配的 PDF')}
      </div>
      <label>
        {busy ? '正在保存…' : '上传至共享资料库'}{' '}
        <input
          type="file"
          accept=".pdf,application/pdf"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void upload(f)
          }}
        />
      </label>
      {error && <div role="alert">{error}</div>}
      <div className="row">
        {bound && (
          <button type="button" onClick={() => choose()}>
            解除关联
          </button>
        )}
        <button type="button" onClick={close}>
          取消
        </button>
      </div>
    </fieldset>
  )
}
