import { mediaUrl } from '../../api'
import { PdfBinding, BindPdf, findPdfs } from './PdfBinding'
import { useContext, useEffect, useRef, useState } from 'react'
import { LuBookOpen } from 'react-icons/lu'
import Link from '../../components/ResourceLink'
import PrepDialog from './PrepDialog'
import type { Entry, Module } from './store'

type Source = NonNullable<Entry['sources']>[number]

export function references(m: Module, e: Entry): Source[] {
  const refs = [...(e.sources ?? [])]
  for (const page of new Set([e.page, ...(e.pages ?? [])])) {
    if (!page || refs.some((r) => r.page === page)) continue
    refs.push({ bookId: e.bookId ?? m.bookId, page, quote: page === e.page ? e.quote : undefined })
  }
  if (!refs.length && e.quote) refs.push({ bookId: e.bookId ?? m.bookId, quote: e.quote })
  return refs.map((r) =>
    r.bookId == null && !r.title ? { ...r, bookId: e.bookId ?? m.bookId } : r
  )
}

export function sourcePage(m: Module, r: Source) {
  const document = m.documents?.find((d) =>
    r.bookId ? d.id === r.bookId : r.title && d.title === r.title
  )
  const text =
    document?.text ??
    ((!r.bookId || r.bookId === m.bookId) && // Pasted text uses an empty book ID and the module title at extraction time.
    ((r.bookId === '' && !m.bookId && !m.localName) ||
      !r.title ||
      r.title === m.localName ||
      r.title === m.title ||
      (r.bookId === m.bookId && !!r.bookId))
      ? m.source
      : '')
  if (!text || !r.page) return text ?? ''
  const marker = '【第' + r.page + '页】'
  const at = text.indexOf(marker)
  if (at < 0) return ''
  return text
    .slice(at + marker.length)
    .split(/【第\d+页】/, 1)[0]
    .trim()
}

export { PrepReport } from './PrepReport'

function highlightExcerpt(text: string, quote?: string) {
  const start = quote ? text.indexOf(quote) : -1
  if (start < 0 || !quote) return <>{text}</>
  return (
    <>
      {text.slice(0, start)}
      <mark>{quote}</mark>
      {text.slice(start + quote.length)}
    </>
  )
}

export function SourceButton({
  m,
  entry,
  inspect,
}: {
  m: Module
  entry: Entry
  inspect?: (e: Entry) => void
}) {
  const pending = useRef<Entry | null>(null)
  const refs = references(m, entry)
  const [selected, set] = useState<number | null>(null)
  const r = selected === null ? undefined : refs[selected]
  const text = r ? sourcePage(m, r) : ''
  const context = useContext(PdfBinding)
  const doc = m.documents?.find((d) =>
    r?.bookId ? d.id === r.bookId : r?.title && d.title === r.title
  )
  const libraryId = !doc?.local ? r?.bookId || doc?.id : undefined
  const matches = !r?.title || !m.localName || r.title === m.localName || r.title === m.title
  const ref = doc ? doc.pdfRef : matches ? m.pdfRef : undefined
  const [choosing, choose] = useState(false)
  const [plain, showPlain] = useState(false)
  const [failed, setFailed] = useState('')
  const [resolved, resolve] = useState<{ path: string; id?: string }>()
  const path = ref?.path
  const lookup = !!r && !!path && !ref?.id && !libraryId
  useEffect(() => {
    if (!lookup || !path) return
    const controller = new AbortController()
    findPdfs({ path }, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) resolve({ path, id: items[0]?.id })
      })
      .catch(() => {
        if (!controller.signal.aborted) resolve({ path })
      })
    return () => controller.abort()
  }, [lookup, path])
  if (!refs.length) return null
  const book = libraryId || ref?.id || (path && resolved?.path === path ? resolved.id : undefined)
  const src =
    book && r?.page
      ? mediaUrl('/books/' + encodeURIComponent(book) + '/page/' + r.page, { width: 1800 })
      : ''
  const pdf = !!src && !plain && failed !== src
  const related = r?.page
    ? m.entries.filter((e) =>
        references(m, e).some(
          (x) =>
            x.page === r.page &&
            (r.bookId ? x.bookId === r.bookId : !x.bookId && x.title === r.title)
        )
      )
    : []
  return (
    <>
      <button
        type="button"
        onClick={() => {
          choose(false)
          showPlain(false)
          setFailed('')
          set(0)
        }}
      >
        <LuBookOpen />
        查看原文{refs.length > 1 ? ' · ' + refs.length : ''}
      </button>
      {r && (
        <PrepDialog
          title={'原文 · ' + entry.name}
          close={() => {
            set(null)
            if (pending.current) inspect?.(pending.current)
            pending.current = null
          }}
          width={780}
        >
          {(dismiss) => (
            <div className="note-source">
              <div className="row prep-tabs">
                {refs.map((item, i) => (
                  <button
                    type="button"
                    key={i}
                    aria-pressed={selected === i}
                    onClick={() => {
                      choose(false)
                      setFailed('')
                      set(i)
                    }}
                  >
                    {item.title ||
                      m.documents?.find((d) => d.id === item.bookId)?.title ||
                      m.localName ||
                      '原文'}
                    {item.page ? ' · 第 ' + item.page + ' 页' : ''}
                  </button>
                ))}
              </div>
              <div className="row prep-tabs">
                {src && (
                  <>
                    <button
                      type="button"
                      aria-pressed={pdf}
                      onClick={() => {
                        showPlain(false)
                        setFailed('')
                      }}
                    >
                      PDF 原页
                    </button>
                    <button type="button" aria-pressed={!pdf} onClick={() => showPlain(true)}>
                      纯文本
                    </button>
                  </>
                )}
                {context && !libraryId && (doc || matches) && (
                  <button type="button" aria-expanded={choosing} onClick={() => choose(!choosing)}>
                    {ref ? '更换 PDF' : '关联 PDF'}
                  </button>
                )}
                {book && (
                  <Link
                    to={
                      '/library/book/' +
                      encodeURIComponent(book) +
                      (r.page ? '?page=' + r.page : '')
                    }
                  >
                    打开资料库原书
                  </Link>
                )}
              </div>
              {choosing && (
                <BindPdf
                  key={doc?.id ?? 'main'}
                  doc={doc?.id}
                  bound={ref}
                  close={() => {
                    choose(false)
                    showPlain(false)
                    setFailed('')
                  }}
                />
              )}
              {lookup && !book && (
                <div role="status">
                  {resolved?.path === path
                    ? '资料库尚未找到此 PDF，请检查扫描状态或重新关联。'
                    : '正在定位 PDF…'}
                </div>
              )}
              {src && failed === src && (
                <div role="status">PDF 原页加载失败，已切换到文字。可点击 PDF 原页重试。</div>
              )}
              {pdf ? (
                <img
                  className="prep-pdf-page fade-in"
                  key={src}
                  src={src}
                  alt={'PDF 第 ' + r.page + ' 页'}
                  onError={() => setFailed(src)}
                />
              ) : (
                <>
                  {r.quote && !text.includes(r.quote) && (
                    <blockquote>留存引文 · {r.quote}</blockquote>
                  )}
                  {text ? (
                    <div
                      key={selected}
                      className="prep-reference fade-in"
                      tabIndex={0}
                      aria-label="原文内容"
                    >
                      {highlightExcerpt(text, r.quote)}
                    </div>
                  ) : (
                    <span>当前未载入对应原文</span>
                  )}
                </>
              )}
              {related.length > 0 && (
                <div className="record-related" aria-live="polite">
                  <strong>本页条目</strong>
                  {related.map((e) =>
                    inspect && entry.id !== e.id ? (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => {
                          pending.current = e
                          dismiss()
                        }}
                      >
                        {e.name}
                      </button>
                    ) : (
                      <em key={e.id} aria-current={entry.id === e.id ? 'true' : undefined}>
                        {e.name}
                      </em>
                    )
                  )}
                </div>
              )}
            </div>
          )}
        </PrepDialog>
      )}
    </>
  )
}
