import { useMemo, useState } from 'react'
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu'
import type { Entry } from './store'
const escapePattern = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function chapters(text: string) {
  const blocks = text.split(
    /(?=【第\s*\d+\s*页】)|(?=^(?:#{1,5}\s+|第[一二三四五六七八九十百〇零\d]+[章节幕部]))/m
  )
  return blocks.flatMap((block) => {
    const marker = block.match(/^【第\s*(\d+)\s*页】/)
    const body = block.slice(marker?.[0].length ?? 0)
    const chunks = body.match(/[\s\S]{1,6000}/gu) ?? ['']
    return chunks.map((part, i) => ({
      label:
        (marker ? '第 ' + marker[1] + ' 页 · ' : '') +
        (part.trim().split('\n')[0]?.slice(0, 28) || '空页') +
        (i ? ' （续）' : ''),
      part,
    }))
  })
}
export default function SourceReader({
  text,
  entries,
  inspect,
}: {
  text: string
  entries: Entry[]
  inspect: (entry: Entry) => void
}) {
  const [query, search] = useState('')
  const [at, jump] = useState(0)
  const pages = useMemo(() => chapters(text), [text])
  const term = query.trim()
  const filtered = useMemo(
    () => pages.filter((p) => !term || p.part.toLowerCase().includes(term.toLowerCase())),
    [pages, term]
  )
  const page = filtered[at]
  const names = useMemo(() => {
    const map = new Map<string, Entry | null>()
    for (const e of entries) if (e.name.trim()) map.set(e.name, map.has(e.name) ? null : e)
    return map
  }, [entries])
  const parts = useMemo(() => {
    if (!page) return []
    const keys = [...names.keys()]
      .filter((n) => names.get(n) && page.part.includes(n))
      .sort((a, b) => b.length - a.length)
    if (term) keys.unshift(term)
    return keys.length
      ? page.part.split(new RegExp('(' + keys.map(escapePattern).join('|') + ')', 'gi'))
      : [page.part]
  }, [page, names, term])
  return (
    <div className="folio-stack fade-in">
      <div className="folio-reader-tools">
        <input
          type="search"
          aria-label="搜索全文"
          placeholder="搜索全文"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            jump(0)
          }}
        />
        <select aria-label="章节与页码" value={at} onChange={(e) => jump(+e.target.value)}>
          {filtered.map((p, i) => (
            <option key={i} value={i}>
              {i + 1} · {p.label}
            </option>
          ))}
        </select>
        <button disabled={!at} aria-label="上一段" onClick={() => jump(at - 1)}>
          <LuChevronLeft />
        </button>
        <span aria-live="polite">
          {page ? at + 1 : 0} / {filtered.length}
        </span>
        <button
          disabled={at + 1 >= filtered.length}
          aria-label="下一段"
          onClick={() => jump(at + 1)}
        >
          <LuChevronRight />
        </button>
      </div>
      <div className="prep-reference folio-reader fade-in" tabIndex={0} key={at + ':' + query}>
        {page
          ? parts.map((v, i) => {
              if (i % 2 === 0) return v
              const e = names.get(v)
              const hit = term && v.toLowerCase() === term.toLowerCase()
              const label = hit ? (
                <mark key={i}>{v}</mark>
              ) : term && v.toLowerCase().includes(term.toLowerCase()) ? (
                v
                  .split(new RegExp('(' + escapePattern(term) + ')', 'gi'))
                  .map((part, j) => (j % 2 ? <mark key={j}>{part}</mark> : part))
              ) : (
                v
              )
              return e ? (
                <button
                  key={i}
                  title={'编辑 · ' + e.kind}
                  aria-label={'编辑' + e.name}
                  onClick={() => inspect(e)}
                >
                  {label}
                </button>
              ) : (
                label
              )
            })
          : '没有匹配的段落'}
      </div>
    </div>
  )
}
