import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuBookOpen, LuCheck, LuFolder, LuSearch, LuX } from 'react-icons/lu'
import { currentImage } from '../../api/imageVersions'
import { client, mediaUrl } from '../../api'
import { useEmbedLibrary } from '../../components/campaigns/useEmbedLibrary'
import ResourceTypeSelector from '../../components/campaigns/ResourceTypeSelector'
import { TYPE_ICONS } from '../../components/campaigns/resourcesShared'
import LazyImg from '../../components/LazyImg'
import { goldBtn, ghostBtn } from '../../components/characters/characterStyles'
import useDialogFocus from '../../hooks/useDialogFocus'
import './resource-picker.css'

const types = ['book', 'map', 'gallery', 'token', 'audio', 'model'] as const
type Kind = (typeof types)[number]
export type Resource = {
  kind: Kind
  id: string
  title: string
  thumb?: string
  url?: string
  pages?: number
  first?: number
  last?: number
}
type Props = {
  initialKind?: Kind
  value: Resource[]
  onConfirm: (items: Resource[]) => void
  onClose: () => void
}
const keyOf = (r: Resource) => r.kind + ':' + r.id
export function resourceThumb(r: Resource): string | undefined {
  if (r.id.startsWith('draft-')) return mediaUrl('/table/media/draft/' + encodeURIComponent(r.id))
  if (r.thumb?.startsWith('/api/') && !r.thumb.includes('?')) return currentImage(r.thumb)
  const id = encodeURIComponent(r.id)
  if (r.kind === 'audio') return mediaUrl('/audio/' + id + '/artwork')
  const segment = r.kind === 'gallery' ? 'maps' : r.kind + 's'
  return mediaUrl('/' + segment + '/' + id + '/thumbnail')
}
function Preview({ r }: { r: Resource }) {
  const Icon = TYPE_ICONS[r.kind]?.Icon ?? LuBookOpen
  const [failed, setFailed] = useState(false)
  return (
    <span className="trp-thumb">
      {!failed && r.thumb ? (
        <LazyImg src={resourceThumb(r)} alt="" onError={() => setFailed(true)} />
      ) : (
        <Icon size={26} />
      )}
    </span>
  )
}
function invalid(r: Resource) {
  return (
    r.kind === 'book' &&
    (!r.pages ||
      !r.first ||
      !r.last ||
      !Number.isInteger(r.first) ||
      !Number.isInteger(r.last) ||
      r.first < 1 ||
      r.last > r.pages ||
      r.last < r.first)
  )
}
export default function ResourcePicker({ value, onConfirm, onClose: dismiss, initialKind }: Props) {
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  function leave(done: () => void) {
    if (closing) return
    if (!initialKind || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      return done()
    setClosing(true)
    timer.current = window.setTimeout(done, 160)
  }
  const onClose = () => leave(dismiss)
  const exit = closing ? ' is-closing' : ''
  const [chosen, setChosen] = useState(value)
  // A restored document has excerpt bounds, but no reliable full-book page count.
  const initial = useRef(value)
  useEffect(() => {
    let active = true
    for (const book of initial.current) {
      if (book.kind !== 'book' || book.pages || !book.last) continue
      void client
        .get('/books/{book_id}', { path: { book_id: book.id } })
        .then(({ page_count }) => {
          if (active && page_count)
            setChosen((items) =>
              items.map((item) => (item === book ? { ...item, pages: page_count } : item))
            )
        })
        .catch(() => {
          // Keep the existing excerpt usable while the source is offline.
        })
    }
    return () => {
      active = false
    }
  }, [])
  const [kind, setKind] = useState<Kind>(initialKind ?? 'book')
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState('')
  const [limit, setLimit] = useState(72)
  const [problem, setProblem] = useState('')
  const [pending, setPending] = useState(new Set<string>())
  const [review, setReview] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  useDialogFocus(dialog, { onClose, initialFocusRef: search })
  const { rows, error } = useEmbedLibrary(kind, query.trim())
  const folders = [...new Set(rows?.map((r) => r.subtitle).filter(Boolean))].sort()
  const items = (rows ?? [])
    .filter((row) => !folder || row.subtitle === folder)
    .flatMap((row) =>
      [row, ...(row.variants ?? [])].map((hit) => {
        const item: Resource = { kind, id: hit.resource_id, title: hit.name }
        if (hit.has_thumbnail) item.thumb = resourceThumb(item)
        else if (kind === 'gallery')
          item.thumb = mediaUrl('/maps/' + encodeURIComponent(item.id) + '/file')
        return { item, folder: row.subtitle }
      })
    )
  const selected = new Set(chosen.map(keyOf))
  useEffect(() => {
    if (grid.current) grid.current.scrollTop = 0
  }, [kind, folder, query])
  function remove(r: Resource) {
    setChosen((prev) => prev.filter((x) => keyOf(x) !== keyOf(r)))
  }
  async function toggle(item: Resource) {
    const key = keyOf(item)
    setProblem('')
    if (selected.has(key)) {
      remove(item)
      return
    }
    if (item.kind !== 'book') {
      setChosen((prev) => [...prev, item])
      return
    }
    setPending((prev) => new Set([...prev, key]))
    setChosen((prev) => [...prev, item])
    try {
      const pages = (await client.get('/books/{book_id}', { path: { book_id: item.id } }))
        .page_count
      if (!pages) throw Error('无可读页码')
      setChosen((prev) =>
        prev.map((x) => (keyOf(x) === key ? { ...item, pages, first: 1, last: pages } : x))
      )
    } catch (e) {
      remove(item)
      setProblem(item.title + ' · ' + (e instanceof Error ? e.message : '读取页数失败，请重试'))
    } finally {
      setPending((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }
  function range(item: Resource, k: 'first' | 'last', n: number) {
    setChosen((prev) => prev.map((x) => (x === item ? { ...x, [k]: n } : x)))
  }
  const bad =
    chosen.some(
      (item) => !(!item.pages && item.last && initial.current.includes(item)) && invalid(item)
    ) && !pending.size
  const selection = (
    <aside className="trp-basket" data-review={review}>
      <h3>已选素材 · {chosen.length}</h3>
      {!chosen.length && <div className="trp-empty">尚未选择素材</div>}
      {chosen.map((item) => (
        <div className="trp-picked" key={keyOf(item)}>
          <div>
            <Preview r={item} />
            <span>{item.title}</span>
            <button
              type="button"
              disabled={pending.has(keyOf(item))}
              aria-label={'移除 ' + item.title}
              onClick={() => remove(item)}
            >
              <LuX />
            </button>
          </div>
          {item.kind === 'book' &&
            (pending.has(keyOf(item)) ? (
              <small>读取页数…</small>
            ) : (
              <div className="trp-pages">
                第
                <input
                  aria-label={item.title + ' 起始页'}
                  type="number"
                  min={1}
                  disabled={!item.pages}
                  title={item.pages ? undefined : '未获取全书页数，保留原选页'}
                  max={item.pages}
                  value={item.first ?? ''}
                  onChange={(e) => range(item, 'first', e.target.valueAsNumber || 0)}
                />
                至
                <input
                  aria-label={item.title + ' 结束页'}
                  type="number"
                  min={1}
                  disabled={!item.pages}
                  title={item.pages ? undefined : '未获取全书页数，保留原选页'}
                  max={item.pages}
                  value={item.last ?? ''}
                  onChange={(e) => range(item, 'last', e.target.valueAsNumber || 0)}
                />
                页{item.pages ? ' / ' + item.pages : ''}
              </div>
            ))}
        </div>
      ))}
    </aside>
  )
  return createPortal(
    <div
      className={'trp-overlay' + (initialKind ? ' grimoire-dialog-scrim' + exit : '')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="trp-title"
        ref={dialog}
        className={'trp-dialog' + (initialKind ? ' grimoire-dialog-panel' + exit : ' fade-in')}
      >
        <header>
          <h2 id="trp-title">
            <LuFolder />
            选择模组素材
          </h2>
          <button type="button" aria-label="关闭" onClick={onClose}>
            <LuX />
          </button>
        </header>
        <div className="trp-body">
          <div className="trp-main" data-review={review}>
            <ResourceTypeSelector
              types={initialKind ? types.filter((t) => t !== 'book') : types}
              value={kind}
              onChange={(k) => {
                setKind(k)
                setFolder('')
                setLimit(72)
              }}
            />
            <label className="trp-search">
              <LuSearch />
              <input
                ref={search}
                aria-label="搜索资源"
                placeholder="搜索资源"
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setFolder('')
                  setLimit(72)
                }}
              />
            </label>
            <select
              value={folder}
              aria-label="文件夹"
              onChange={(e) => {
                setFolder(e.target.value)
                setLimit(72)
              }}
            >
              <option value="">全部文件夹</option>
              {folders.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
            <div ref={grid} className="trp-results" aria-busy={!rows}>
              {error ? (
                <p role="alert">{error}</p>
              ) : !rows ? (
                <div className="trp-empty">读取素材…</div>
              ) : !items.length ? (
                <div className="trp-empty">没有匹配的素材</div>
              ) : (
                <div className="trp-grid" key={kind}>
                  {items.slice(0, limit).map(({ item, folder }) => {
                    const key = keyOf(item)
                    return (
                      <button
                        type="button"
                        className="trp-item"
                        title={[folder, item.title].filter(Boolean).join(' / ')}
                        key={key}
                        disabled={pending.has(key)}
                        aria-pressed={selected.has(key)}
                        onClick={() => void toggle(item)}
                      >
                        <Preview r={item} />
                        <span>{item.title}</span>
                        {selected.has(key) && <LuCheck className="trp-check" />}
                      </button>
                    )
                  })}
                </div>
              )}
              {items.length > limit && (
                <button type="button" style={ghostBtn} onClick={() => setLimit(limit + 72)}>
                  显示更多 · {items.length - limit}
                </button>
              )}
            </div>
          </div>
          {selection}
        </div>
        {(problem || bad) && <div role="alert">{problem || '页码超出范围，请检查已选素材。'}</div>}
        <footer>
          <button type="button" className="trp-review" onClick={() => setReview(!review)}>
            {review ? '返回选材' : '已选 ' + chosen.length + ' · 调整页码'}
          </button>
          <button type="button" style={ghostBtn} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            style={goldBtn}
            disabled={!!pending.size || bad || (!chosen.length && !value.length)}
            onClick={() => leave(() => onConfirm(chosen))}
          >
            确认选择{chosen.length ? ' (' + chosen.length + ')' : ''}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  )
}
