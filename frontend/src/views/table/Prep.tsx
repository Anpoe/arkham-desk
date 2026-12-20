import PrepMeter from './PrepMeter'
import SourceReader from './SourceReader'
import EntryBody from './EntryBody'
import './folio.css'
import {
  getPrepKinds,
  getFocusLabels,
  getEntryTemplate,
  getEntrySections,
  isDefaultEntryTemplate,
} from './prepTemplates'
import { PdfBinding, findPdfs } from './PdfBinding'
import { SourceButton } from './PrepReferences'
import api from '../../api/client'
import { mergeParsed } from './notes'
import TableConfirmDialog, { type ConfirmOptions } from './TableConfirmDialog'
import ReviewDialog from './ReviewDialog'
import { resourceThumb } from './ResourcePicker'
import Floating from '../../components/Floating'
import ArtPanel from './ArtPanel'
import { associate, identify } from './art'
import {
  qualityIssues,
  prepTasks,
  proofTasks,
  divide,
  sourceKey,
  previewEntries,
  reconcile,
  type Progress,
} from './prepProgress'
import { indexModule, proofModule } from './store'
import { createPortal } from 'react-dom'
import useAnchoredMenu from '../../hooks/useAnchoredMenu'
import { StoryEditor, StoryPicker } from './StoryDialogs'
import { reference, storyChoices, storyKey } from './story'
import PrepDialog from './PrepDialog'
import { NoteFields } from './NoteFields'
import { Notebook } from './Notebook'
import { resolveLinks, removeNote } from './notes'
import PrepArt from './PrepArt'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import Link from '../../components/ResourceLink'
import {
  LuBookOpen,
  LuBookMarked,
  LuEllipsis,
  LuPlus,
  LuSparkles,
  LuLibrary,
  LuFileUp,
  LuNotebookPen,
  LuChevronRight,
  LuChevronLeft,
  LuDices,
  LuSettings,
  LuTrash2,
  LuPencilLine,
  LuLock,
  LuFeather,
  LuPaperclip,
  LuClipboardPaste,
} from 'react-icons/lu'
import { useTable, bindSettings, parseModule, type Module, type Entry } from './store'
import { readLocal } from './prepImport'
import ResourcePicker, { type Resource } from './ResourcePicker'
import ModuleShelf from './ModuleShelf'
import { archiveMedia, collect, sources, type Attachment } from './moduleResources'
import { goldBtn, ghostBtn, disabledBtn } from '../../components/characters/characterStyles'
import usePageTitle from '../../hooks/usePageTitle'
import './prep.css'

const steps = {
  library: '从资料库选择',
  file: '导入本地文件',
  paste: '粘贴原文',
  entry: '添加条目',
  edit: '编辑模组',
}
type Step = keyof typeof steps

function entrySources(
  e: Pick<Entry, 'page' | 'pages' | 'quote' | 'sources' | 'facts'>,
  part: ReturnType<typeof sources>[number]
) {
  const refs = [...(e.sources ?? [])]
  for (const f of e.facts ?? []) {
    if ((f.page || f.quote) && !refs.some((r) => r.page === f.page && r.quote === f.quote))
      refs.push({ page: f.page, quote: f.quote })
  }
  for (const page of new Set([e.page, ...(e.pages ?? [])])) {
    if (page && !refs.some((r) => r.page === page))
      refs.push({ page, quote: page === e.page ? e.quote : undefined })
  }
  if (!refs.length && e.quote) refs.push({ quote: e.quote })
  return refs.map((r) => ({ ...r, title: part.title, bookId: part.bookId }))
}

function indexBatches(parts: ReturnType<typeof sources>) {
  const batches: string[] = []
  for (const part of parts) {
    const last = batches.length - 1
    if (last < 0 || batches[last].length + part.text.length > 30000) batches.push(part.text)
    else batches[last] += part.text
  }
  return batches
}

function uid() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
}
function availableName(name: string, existing: string[], extension = '') {
  const used = new Set(existing.map((item) => item.toLowerCase()))
  const base = name.slice(0, name.length - extension.length)
  let candidate = name
  for (let n = 2; used.has(candidate.toLowerCase()); n++)
    candidate = base + ' (' + n + ')' + extension
  return candidate
}
function blank(): Module {
  return { id: uid(), title: '', system: 'coc', entries: [] }
}

function NewModuleDialog({ close }: { close: (title: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const submitted = useRef('')
  const [name, setName] = useState('')
  return (
    <PrepDialog
      title="新建模组"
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
            创建
          </button>
        </form>
      )}
    </PrepDialog>
  )
}

// Only the most recently visited prep view is held in memory. Never serialize
// source documents, draft edits or a local PDF into browser history/storage.
type PrepSnapshot = {
  key: string
  path: string
  draft: Module | null
  mode: string
  kind: string
  selected: string
  q: string
  shelf: string
  local: { id: string; file: File } | null
}
let lastPrep: PrepSnapshot | undefined
export default function Prep() {
  const location = useLocation()
  const path = location.pathname + location.search + location.hash
  const [prior] = useState(() =>
    lastPrep?.path === path && (lastPrep.key === location.key || location.state?.restoreView)
      ? lastPrep
      : undefined
  )

  const { modules, settings, saveModule, deleteModule, saveSettings } = useTable()
  const [params, setParams] = useSearchParams()

  const [draft, setDraft] = useState<Module | null>(prior?.draft ?? null)
  const [empty, setEmpty] = useState(blank)
  const current = params.has('home')
    ? undefined
    : modules.find((x) => x.id === (params.get('module') || empty.id))
  const stories = settings?.stories ?? []
  const story = stories.find((s) => s.id === (current ? current.storyId : params.get('story')))
  const members = modules.filter((x) =>
    story ? x.storyId === story.id : !stories.some((s) => s.id === x.storyId)
  )
  const m = draft ?? current ?? (story ? { ...empty, storyId: story.id } : empty)
  const [storyDialog, showStory] = useState<'manage' | 'reuse' | 'link' | null>(null)
  const choices = story ? storyChoices(m, members) : []
  const reuse = choices.length ? (
    <button onClick={() => showStory('reuse')}>
      <LuLibrary />
      引用故事集条目
    </button>
  ) : null
  function visitStory(id?: string) {
    setDraft(null)
    setEmpty(blank())
    local.current = null
    setParams(id ? { story: id } : {})
  }
  const [naming, setNaming] = useState(false)
  const [startAction, setStartAction] = useState<'paste' | 'file' | 'library' | null>(null)
  const [chosenFor, chooseRule] = useState('')
  const supported = true
  const ruleSelected = chosenFor === m.id || !!m.prep
  const kinds = getPrepKinds(m.system)
  const focusLabels = getFocusLabels(m.system)
  const [mode, setMode] = useState(prior?.mode ?? '分类笔记')
  const [selected, setSelected] = useState(prior?.selected ?? '')
  const [q, search] = useState(prior?.q ?? '')
  const [kind, filter] = useState(prior?.kind ?? '人物')
  const [shelf, showShelf] = useState(prior?.shelf ?? '')
  const [error, fail] = useState('')
  const [progress, status] = useState('')
  const [picking, setPicking] = useState(false)
  const [documentId, selectDocument] = useState('')
  const [feedback, notify] = useState('')
  const local = useRef<{ id: string; file: File } | null>(prior?.local ?? null)
  const pdf = local.current?.id === m.id ? local.current.file : undefined
  const documents = m.documents ?? []
  const doc = documents.find((d) => d.id === documentId)
  const canArchive = !!pdf || !!m.resources?.some((r) => r.kind === 'book')
  const hasText = !!m.source?.trim() || documents.some((d) => d.text.trim())
  const length = (m.source?.length ?? 0) + documents.reduce((n, d) => n + d.text.length, 0)
  const raw = params.get('step')
  const step = raw && Object.hasOwn(steps, raw) ? (raw as Step) : null
  const fresh = !step && (!params.get('module') || !current || params.has('home'))
  const heading = step ? steps[step] : '编辑模组'
  usePageTitle(fresh ? '备团' : '备团 · ' + heading)
  const [resume, setResume] = useState<Step>('edit')
  function enter(next: Step) {
    const route = new URLSearchParams(params)
    route.set('module', m.id)
    route.delete('home')
    route.set('step', next)
    setParams(route, { replace: !fresh })
    setResume(next)
    if (next === 'paste' || next === 'file') selectDocument('')
    setSourceOpen(['paste', 'file'].includes(next))
    fail('')
  }
  function back() {
    lastPrep = undefined
    controller.current?.abort()
    controller.current = null
    status('')
    fail('')
    notify('')
    if (!current && draft) {
      setParams(story ? { story: story.id } : {}, { replace: true })
      return
    }
    if (draft && draft !== sent.current) saveModule(draft)
    open('')
  }
  const systemFolder = m.system === 'dnd' ? 'Dungeons and Dragons 5e' : 'Call of Cthulhu 7e'
  const archiveDir = systemFolder + '/冒险模组 Adventures'
  const archiveHint = 'PDF、TXT、Markdown 原件将自动保存到共享资料库 · ' + archiveDir
  const upload = useRef<HTMLInputElement>(null)
  const [reviewing, review] = useState(false)
  const [sourceOpen, setSourceOpen] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const run = useCallback(async (task: (signal: AbortSignal) => Promise<void>) => {
    const c = new AbortController()
    controller.current = c
    fail('')
    notify('')
    status('读取中…')
    try {
      await task(c.signal)
    } catch (e) {
      if (!c.signal.aborted) fail(e instanceof Error ? e.message : String(e))
    } finally {
      if (controller.current === c) {
        controller.current = null
        status('')
      }
    }
  }, [])
  useLayoutEffect(() => {
    if (!step) {
      controller.current?.abort()
      controller.current = null
      status('')
      fail('')
    } else if (step === 'file' || step === 'paste') {
      setSourceOpen(true)
    }
  }, [step])
  useEffect(() => () => controller.current?.abort(), [])
  const sent = useRef<Module | null>(null)
  useLayoutEffect(() => {
    if (!draft || progress || sent.current === draft) return
    sent.current = draft
    saveModule(draft)
  }, [draft, progress, saveModule])
  useLayoutEffect(() => {
    if (current && draft === sent.current && draft?.id === current.id) setDraft(null)
  }, [current, draft])
  function edit(change: Partial<Module>) {
    setDraft({ ...m, ...change })
    fail('')
  }
  function open(id: string) {
    setMode('分类笔记')
    lastPrep = undefined
    setDraft(null)
    setEmpty(blank())
    setSourceOpen(false)
    selectDocument('')
    local.current = null
    notify('')
    setParams(id ? { module: id } : story ? { story: story.id } : {}, { replace: !!current || !!step })
    setResume('edit')
    setSelected('')
    filter('人物')
    search('')
    fail('')
  }
  const visible = m.entries.filter(
    (e) => (!kind || kind === e.kind) && (e.name + e.text).toLowerCase().includes(q.toLowerCase())
  )
  const entry = m.entries.find((e) => e.id === selected) ?? visible[0]
  function update(patch: Partial<Entry>) {
    edit({ entries: m.entries.map((e) => (e === entry ? { ...e, ...patch } : e)) })
  }
  function add(entries: Entry[]) {
    filter('')
    search('')
    setSelected(entries[0]?.id ?? '')
    edit({ entries: [...m.entries, ...entries] })
  }
  async function importSource(source: string, file: File, signal: AbortSignal) {
    signal.throwIfAborted()
    if (source.length > 1000000) throw Error('超过 100 万字符，请分段导入。')
    const names = documents.map((d) => d.title)
    if (m.localName) names.push(m.localName)
    const localName = availableName(file.name, names, file.name.match(/\.[^.]+$/)?.[0])
    const duplicate = localName !== file.name
    if (!duplicate && m.source && !confirm('替换手动或本地原文？资料库文件和已有条目会保留。'))
      return
    local.current = /\.pdf$/i.test(file.name) ? { id: m.id, file } : null
    setView('原文')
    const next: Module = {
      ...m,
      pdfRef: undefined,
      source,
      title:
        m.title ||
        availableName(
          localName.replace(/\.[^.]+$/, ''),
          modules.map((x) => x.title)
        ),
      documents:
        duplicate && (m.localName || m.source)
          ? [
              ...documents,
              {
                local: true,
                pdfRef: m.pdfRef,
                id: uid(),
                title: m.localName || '补充原文',
                text: m.source ?? '',
              },
            ]
          : m.documents,
      bookId: undefined,
      localName,
    }
    let result = ''
    if (
      local.current &&
      confirm('同时提取图片？图片将自动保存到共享地图和画廊。取消仍会将原件保存到共享资料库。')
    ) {
      const warnings = await archiveMedia(
        { ...next, resources: [] },
        file,
        status,
        signal,
        (items) => {
          next.assets = items
        }
      )
      signal.throwIfAborted()
      if (!warnings.length) archived.current = file
      result = warnings.join('；')
    }
    signal.throwIfAborted()
    status('保存到共享资料库…')
    let savedPath = ''
    try {
      const saved = (await api.upload('/files/upload', file, {
        destination: 'books',
        relative_dir: archiveDir,
        on_conflict: 'rename',
      })) as { path: string }
      savedPath = saved.path
      if (local.current) next.pdfRef = { path: savedPath, title: file.name }
      await api.post('/rescan', { scope: 'books/' + archiveDir, metadata_mode: 'new' })
      if (next.pdfRef) next.pdfRef = (await findPdfs({ path: savedPath }, signal))[0] ?? next.pdfRef
    } catch (error) {
      const warning = savedPath
        ? '原件已保存，请稍后重新扫描资料库'
        : '备团已导入，原件未存入共享资料库'
      result = [result, warning + '：' + String(error)].filter(Boolean).join('；')
    }
    signal.throwIfAborted()
    enter('file')
    edit(next)
    if (result) fail(result)
    else
      notify(
        '已存入共享资料库 · ' +
          savedPath +
          (archived.current === file ? ' · ' + (next.assets?.length || 0) + ' 张图片' : '')
      )
  }
  function selectResources(items: Resource[]) {
    if (
      documents.some(
        (d) =>
          !d.local &&
          d.edited &&
          !items.some(
            (r) => r.kind === 'book' && r.id === d.id && r.first === d.first && r.last === d.last
          )
      ) &&
      !confirm('移除书籍或调整页码会丢弃对应的原文编辑，继续吗？')
    )
      return
    setPicking(false)
    if (!items.length && !m.resources?.length) return
    void run(async (signal) => {
      const { documents: docs, warnings } = await collect(m, items, status, signal)
      signal.throwIfAborted()
      const first = items.find((r) => r.kind === 'book') ?? items[0]
      enter('library')
      selectDocument(docs.find((d) => !d.local)?.id ?? '')
      edit({ resources: items, documents: docs, title: m.title || first?.title || '' })
      showShelf('')
      setSourceOpen(mode !== '图片' && mode !== '地图' && (!!docs.length || !!m.source))
      if (warnings.length) fail('已关联文件，以下原文未读入。' + warnings.join('；'))
    })
  }
  const [view, setView] = useState('原文')
  const [vision, setVision] = useState('本地')
  const archived = useRef<File | null>(null)
  async function enrichDndEntries(entries: Entry[]) {
    const targets = entries
      .filter(
        (e) =>
          ['怪物', '宝藏与物品', '规则'].includes(e.kind) && !e.text.includes('【图鉴参考')
      )
      .map((e) => ({ id: e.id, kind: e.kind, name: e.name }))
    let matches: Record<
      string,
      { contentType: string; name: string; source: string; text: string; tags: string[] }
    > = {}
    if (targets.length) {
      const res = (await api.post('/table/dnd-lookup', { items: targets })) as {
        matches: typeof matches
      }
      matches = res.matches ?? {}
    }
    const count = Object.keys(matches).length
    const next = entries.map((e) => {
      const hit = matches[e.id]
      let text = e.text
      let tags = e.tags
      if (hit) {
        const block = `【图鉴参考 · ${hit.source}】\n${hit.text}`
        text = text.trim() ? `${text.trim()}\n\n${block}` : block
        const merged = [...new Set([...(e.tags ?? []), ...(hit.tags ?? [])])]
        if (merged.length) tags = merged
      }
      if (
        e.kind === '怪物' &&
        (hit || /(护甲等级|生命值|\bAC\b|\bHP\b)/.test(text))
      ) {
        text = text.replace(/^待补数据块[。：:\s]*/, '').trim()
      }
      return text === e.text && tags === e.tags ? e : { ...e, text, tags }
    })
    return { next, count }
  }

  function parse(imagesOnly = false) {
    if (!imagesOnly && !ruleSelected) return
    const original = imagesOnly ? [] : sources(m)
    const reviews = proofTasks(original)
    const source = sourceKey(m, settings, original)
    const resume = !imagesOnly && m.prep?.source === source ? structuredClone(m.prep) : undefined
    const job: Progress = resume ?? {
      source,
      parts: prepTasks(original),
      batches: original.length > 1 ? indexBatches(original) : [],
      indexed: 0,
      index: [],
      rows: [],
      checked: 0,
      supplements: [],
      warnings: '',
      preview: [],
    }
    const { parts, batches, index, rows: batchesOfEntries, supplements } = job
    const extract =
      canArchive &&
      !resume &&
      (imagesOnly || archived.current !== pdf || m.resources?.some((r) => r.kind === 'book'))
    const recognize = vision !== '本地' && (canArchive || !!m.assets?.length)
    const message = [
      imagesOnly ? '' : m.system === 'dnd' ? 'D&D 5e · ' : 'CoC 7 版 · ',
      recognize
        ? vision === '深度'
          ? '将发送较高清图片、可用的 PDF 原页、原文片段和条目名称至视觉服务，可能计费。'
          : '将发送缩略图、原文片段和条目名称至视觉服务，可能计费。'
        : '',
      extract ? '图片将自动保存到共享地图和画廊。' : '',
      parts.length
        ? (resume
            ? '继续上次进度，已完成 ' + job.rows.length + ' 项提取。'
            : m.prep
              ? '原文或设置已改变，保留现有草稿并重新追加。'
              : '') +
          (original.length === 1 ? '整篇阅读' : '分段阅读并建立索引') +
          '，分 ' +
          parts.length +
          ' 项提取并逐段复核。预计请求 ' +
          (parts.length +
            reviews.length +
            batches.length -
            job.indexed -
            job.rows.length -
            job.checked) +
          ' 次。断连时最多自动重试一次，拆分可能增加请求。24 小时内优先复用相同请求，其他请求可能计费。结果将追加并自动保存。'
        : '',
    ].join('')
    if (!message || !confirm(message)) return
    setSourceOpen(false)
    void run(async (signal) => {
      const entries = batchesOfEntries.flat()
      let warningsText = job.warnings
      let reused = 0
      let assets: Attachment[] = m.assets ?? []
      if (extract) {
        const warnings = await archiveMedia(m, pdf, status, signal, (items) => {
          assets = items
          setDraft({ ...m, assets })
        })
        warningsText = warnings.join('；')
        notify(
          '模组中有 ' +
            assets.length +
            ' 张图片' +
            (warnings.length ? ' · ' + warnings.join('；') : '')
        )
      }

      function checkpoint() {
        job.warnings = warningsText
        job.preview = previewEntries(job, reconcile(m, []), m.system)
        const draft = {
          ...m,
          assets,
          entries: reconcile(m, job.preview),
          prep: structuredClone(job),
        }
        sent.current = draft
        setDraft(draft)
        saveModule(draft)
      }
      let retried = false
      const stage = async <T extends { cached?: boolean; warnings?: string[] }>(
        label: string,
        execute: () => Promise<T>,
        split?: () => void
      ) => {
        signal.throwIfAborted()
        status(label)
        try {
          const data = await execute()
          signal.throwIfAborted()
          if (data.cached) reused++
          if (data.warnings?.length)
            warningsText += '\n' + data.warnings.map((w) => label + ' · ' + w).join('\n')
          return data
        } catch (err) {
          if (signal.aborted) throw err
          const reason = err instanceof Error ? err.message : String(err)
          const disconnected = /未收到正文|没有返回正文|HTTP 50[234]|连接失败|Failed to fetch/.test(
            reason
          )
          if (disconnected) split?.()
          checkpoint()
          if (disconnected && !retried) {
            retried = true
            status(label + ' · 连接中断，稍后重试')
            await new Promise((resolve) => setTimeout(resolve, 2000))
            signal.throwIfAborted()
            return undefined
          }
          throw Error(label + '失败 · ' + reason + ' 可从断点继续。')
        }
      }
      while (job.indexed < batches.length) {
        const i = job.indexed
        const text = batches[i]
        const result = await stage(
          '第 1 步 · 建立索引 ' + (i + 1) + '/' + batches.length,
          () => indexModule(bindSettings({ ...m, entries: [] }, settings), text, index),
          () => batches.splice(i, 1, ...divide(text))
        )
        if (!result) continue
        for (const entity of result.entities) {
          const prior = index.find((e) => e.name === entity.name && e.kind === entity.kind)
          if (prior) prior.aliases = [...new Set([...prior.aliases, ...entity.aliases])]
          else index.push(entity)
        }
        job.indexed++
        checkpoint()
      }
      while (batchesOfEntries.length < parts.length) {
        const i = batchesOfEntries.length
        const part = parts[i]
        const data = await stage(
          '第 2 步 · ' +
            focusLabels[part.focus] +
            ' ' +
            (i + 1) +
            '/' +
            parts.length +
            ' · ' +
            part.title,
          () =>
            parseModule(
              bindSettings({ ...m, entries: [], title: part.title || m.title }, settings),
              part.text,
              index,
              part.focus
            ),
          () => parts.splice(i, 1, ...divide(part.text).map((text) => ({ ...part, text })))
        )
        if (!data) continue
        if (
          (data.interrupted ||
            (data.entries.every((e) => e.kind === '待核对') && data.entries.length > 0)) &&
          divide(part.text).length > 1
        ) {
          parts.splice(i, 1, ...divide(part.text).map((text) => ({ ...part, text })))
          checkpoint()
          if (retried) throw Error('第 2 步 · 输出中断，已缩小任务，可从断点继续。')
          retried = true
          continue
        }
        if (
          i === 0 &&
          !m.title.trim() &&
          m.source &&
          !m.localName &&
          data.suggestedTitle &&
          part.text.includes(data.suggestedTitle)
        ) {
          job.suggestedTitle = data.suggestedTitle
        }
        const rows = data.entries.map((e) => ({
          ...e,
          id: uid(),
          bookId: part.bookId,
          sources: entrySources(e, part),
          name: e.kind === '待核对' ? '待核对 · 第 ' + (i + 1) + ' 段' : e.name,
        }))
        if (parts.length > 1) {
          for (const e of rows) {
            if (e.kind !== '待核对' && !index.some((x) => x.name === e.name && x.kind === e.kind))
              index.push({ kind: e.kind, name: e.name, aliases: [] })
          }
        }
        entries.push(...rows)
        batchesOfEntries.push(rows)
        checkpoint()
      }
      if (parts.length) status('第 3 步 · 整合条目与关联')
      const combined = mergeParsed(entries, [], m.system)
      while (job.checked < reviews.length) {
        const i = job.checked
        const part = reviews[i]
        const rows = batchesOfEntries.flatMap((batch, j) =>
          parts[j].group === part.group ? batch : []
        )
        const pages = new Set([...part.text.matchAll(/【第(\d+)页】/g)].map((x) => Number(x[1])))
        const notes = combined.filter(
          (e) =>
            (e.bookId === part.bookId &&
              (part.text.includes(e.name) ||
                index.some(
                  (n) =>
                    n.kind === e.kind &&
                    n.name === e.name &&
                    n.aliases?.some((a) => a && part.text.includes(a))
                ))) ||
            (rows.some(
              (row) => row.kind === e.kind && row.name === e.name && row.bookId === e.bookId
            ) &&
              (!pages.size || !e.pages?.length || e.pages.some((page) => pages.has(page))))
        )
        if (!notes.length) warningsText += ' 第 ' + (i + 1) + ' 段未提取到内容。'
        const proof = await stage('第 4 步 · 核对原文 ' + (i + 1) + '/' + reviews.length, () =>
          proofModule(
            bindSettings({ ...m, title: part.title || m.title, entries: notes }, settings),
            part.text,
            index
          )
        )
        if (!proof) continue
        for (const rule of proof.exposures) {
          const original = notes[rule.ref - 1]
          if (!original) continue
          const target = entries.find((e) => e.id === original.id)
          if (target)
            target.disclosure = [
              ...new Set([...(target.disclosure?.split('\n') ?? []), rule.disclosure]),
            ].join('\n')
        }
        for (const { quote, ...item } of proof.additions) {
          const match =
            combined.find(
              (e) => e.name === item.name && e.kind === item.kind && e.bookId === part.bookId
            ) ?? combined.find((e) => e.name === item.name && e.bookId === part.bookId)
          const name = match && match.kind !== item.kind ? item.name + ' · ' + item.kind : item.name
          supplements.push({
            ...item,
            name,
            text: quote,
            quote,
            sources: entrySources({ ...item, quote }, part),
            id: uid(),
            bookId: part.bookId,
            secret: item.kind !== '导入',
          })
        }
        job.checked++
        checkpoint()
      }
      const merged = mergeParsed(entries, supplements, m.system)
      if (!imagesOnly && !merged.length) throw Error('未提取到条目，请检查原文。')
      const pending = merged.filter((e) => e.kind === '待核对').length
      const unresolved: string[] = []
      const linked = resolveLinks(imagesOnly ? m.entries : reconcile(m, []), merged, unresolved)
      let all = imagesOnly ? m.entries : reconcile(m, linked)
      if (!imagesOnly && m.system === 'dnd' && all.length) {
        try {
          status('自动关联本地 D&D 图鉴数据…')
          const { next: enriched } = await enrichDndEntries(all)
          all = enriched
        } catch {
          // Keep parsed entries intact if local lookup is unavailable.
        }
      }
      const prepReport = imagesOnly
        ? m.prepReport
        : [
            ...new Set([
              ...warningsText
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean),
              ...unresolved,
              ...qualityIssues(original.map((p) => p.text).join('\n'), linked, all, m.system),
            ]),
          ]
      const next = {
        ...m,
        title: m.title.trim() ? m.title : job.suggestedTitle || m.title,
        entries: all,
        prepReport,
        prep: imagesOnly ? m.prep : undefined,
      }
      assets = assets.map((a) => associate(next, a))
      setDraft({ ...next, assets })
      if (recognize) {
        for (const [i, a] of assets.entries()) {
          if (a.recognized && (a.recognized !== '智能' || vision !== '深度')) continue
          status('识别图片 ' + (i + 1) + ' / ' + assets.length)
          const item = await identify(next, a, vision, pdf)
          signal.throwIfAborted()
          assets = assets.map((r, j) => (j === i ? item : r))
          setDraft({ ...next, assets })
        }
      }
      notify(
        [
          merged.length ? '已解析 ' + (merged.length - pending) + ' 条' : '',
          pending ? '待核对 ' + pending + ' 段' : '',
          reused ? '复用 ' + reused + ' 次请求' : '',
          assets.length ? '模组中有 ' + assets.length + ' 张图片' : '',
        ]
          .filter(Boolean)
          .join(' · ') || '未找到图片'
      )
      if (imagesOnly && warningsText) fail(warningsText)
      if (!imagesOnly && prepReport?.length)
        fail(
          '已解析 ' +
            (merged.length - pending) +
            ' 条 · 备团报告有 ' +
            prepReport.length +
            ' 项待核对'
        )
      if (imagesOnly) {
        setView('图片素材')
        setSourceOpen(true)
        return
      }
      filter('')
      search('')
      setSelected(merged[0].id)
      setDraft({ ...next, assets })
      setMode('分类笔记')
      setSourceOpen(false)
    })
  }
  const [more, setMore] = useState(false)
  const [confirmOpts, setConfirmOpts] = useState<ConfirmOptions | null>(null)
  const { triggerRef, panelRef, style } = useAnchoredMenu<HTMLButtonElement, HTMLDivElement>(more, {
    width: 224,
    gap: 6,
  })
  useEffect(() => {
    if (!more) return
    const outside = (event: Event) => {
      const target = event.target as Node
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target))
        setMore(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMore(false)
        triggerRef.current?.focus()
      }
    }
    panelRef.current?.querySelector<HTMLElement>('select,button,a')?.focus({ preventScroll: true })
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [more, panelRef, triggerRef])
  const recent = story ? members[0] : modules[0]
  const sharedWith =
    story && entry
      ? members.filter(
          (x) => x.id !== m.id && x.entries.some((e) => storyKey(x, e) === storyKey(m, entry))
        )
      : []
  const saved = current

  const createEntry = (category?: string) => {
    const nextKind =
      category ??
      (mode === '时间线'
        ? '事件'
        : mode === '规划图'
          ? '场景'
          : mode === '关系图'
            ? '人物'
            : kind || '场景')
    setMode('编辑')
    enter('entry')
    add([
      {
        name: '新条目',
        id: uid(),
        text:
          nextKind === '随机表' ||
          (m.system === 'dnd' && nextKind === '怪物') ||
          getEntrySections(m.system, nextKind).length
            ? ''
            : getEntryTemplate(m.system, nextKind),
        kind: nextKind,
        secret: true,
      },
    ])
  }
  const manage = (
    <>
      {' '}
      {modules.length > 0 && (
        <select
          aria-label="选择模组"
          value={current?.id ?? ''}
          onChange={(e) => {
            setMore(false)
            open(e.target.value)
          }}
          disabled={!!progress}
        >
          <option value="">新模组</option>
          {modules.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title.trim() || '未命名模组'}
            </option>
          ))}
        </select>
      )}
      {current && (
        <button
          style={ghostBtn}
          disabled={!!progress}
          onClick={() => {
            setMore(false)
            open('')
          }}
        >
          <LuPlus />
          新建
        </button>
      )}
    </>
  )
  function library() {
    setPicking(true)
  }
  return (
    <PdfBinding.Provider
      value={{
        directory: archiveDir,
        bind: (doc, pdfRef) => {
          if (doc) edit({ documents: documents.map((d) => (d.id === doc ? { ...d, pdfRef } : d)) })
          else edit({ pdfRef })
        },
      }}
    >
      {naming && (
        <NewModuleDialog
          close={(title) => {
            setNaming(false)
            if (!title) return
            const next = { ...blank(), title, storyId: story?.id }
            saveModule(next)
            open(next.id)
          }}
        />
      )}
      {startAction && (
        <PrepDialog title="选择备团规则" width={420} close={() => setStartAction(null)}>
          <div className="prep-rule-options">
            <button
              style={goldBtn}
              onClick={() => {
                chooseRule(m.id)
                if (m.system !== 'coc') edit({ system: 'coc' })
                setStartAction(null)
                if (startAction === 'library') library()
                else if (startAction === 'file') upload.current?.click()
                else enter('paste')
              }}
            >
              CoC 7 版
              <LuChevronRight />
            </button>
            <button
              style={goldBtn}
              onClick={() => {
                chooseRule(m.id)
                if (m.system !== 'dnd') edit({ system: 'dnd' })
                setStartAction(null)
                if (startAction === 'library') library()
                else if (startAction === 'file') upload.current?.click()
                else enter('paste')
              }}
            >
              D&amp;D 5e
              <LuChevronRight />
            </button>
          </div>
        </PrepDialog>
      )}
      {picking && (
        <ResourcePicker
          value={m.resources ?? []}
          onClose={() => setPicking(false)}
          onConfirm={selectResources}
        />
      )}
      <div
        key={fresh ? story?.id ?? 'home' : m.id}
        onClickCapture={(e) => {
          if (
            e.button !== 0 ||
            e.ctrlKey ||
            e.metaKey ||
            e.shiftKey ||
            e.altKey ||
            !(e.target instanceof Element) ||
            !e.target.closest('a[href]')
          )
            return
          lastPrep = {
            key: location.key,
            path,
            draft,
            mode,
            kind,
            selected,
            q,
            shelf,
            local: local.current,
          }
        }}
        className={'prep fade-in ' + (fresh ? '' : 'notes-workspace')}
      >
        {storyDialog === 'manage' && (
          <StoryEditor
            story={story}
            stories={stories}
            modules={modules}
            close={() => showStory(null)}
            save={(name, ids) => {
              const id = story?.id ?? uid()
              saveSettings({
                ...settings,
                stories: story
                  ? stories.map((s) => (s === story ? { id, name } : s))
                  : [...stories, { id, name }],
              })
              for (const x of modules) {
                if (ids.has(x.id) && !x.storyId) saveModule({ ...x, storyId: id })
                else if (x.storyId === id && !ids.has(x.id))
                  saveModule({
                    ...x,
                    storyId: undefined,
                    entries: x.entries.map((e) => ({ ...e, storyKey: uid() })),
                  })
              }
              showStory(null)
              if (!story) visitStory(id)
            }}
          />
        )}
        {(storyDialog === 'reuse' || storyDialog === 'link') && (
          <StoryPicker
            choices={choices}
            link={storyDialog === 'link'}
            close={() => showStory(null)}
            choose={(choice) => {
              showStory(null)
              const item = reference(choice, uid())
              if (storyDialog === 'link' && entry) {
                const links = [...(entry.links ?? []), { to: item.id, label: '关联' }]
                edit({
                  entries: [...m.entries.map((e) => (e === entry ? { ...e, links } : e)), item],
                })
              } else {
                setMode('编辑')
                enter('entry')
                add([item])
              }
            }}
          />
        )}
        <header>
          {fresh ? (
            <h1>
              <LuNotebookPen size={20} />
              备团
            </h1>
          ) : (
            <>
              <nav aria-label="备团导航" className="prep-route">
                <button aria-label="返回备团" title="返回备团" onClick={back}>
                  <LuChevronLeft />
                </button>
                <span className="prep-location" aria-current="page">
                  {heading}
                </span>
                <label className="bar-field">
                  模组名
                  <input
                    disabled={!!progress}
                    title={m.title || heading}
                    aria-label="模组名"
                    placeholder="为冒险命名…"
                    value={m.title}
                    onChange={(e) => edit({ title: e.target.value })}
                  />
                </label>
                <label className="bar-field">
                  规则系统
                  <select
                    disabled={!!progress}
                    aria-label="规则系统"
                    value={m.system}
                    onChange={(e) => edit({ system: e.target.value as Module['system'] })}
                  >
                    <option value="coc">COC 7 版</option>
                    <option value="dnd">D&amp;D 5e</option>
                  </select>
                </label>
              </nav>
              <div className="banner-buttons">
                <button disabled={!!progress} onClick={() => showShelf('全部')}>
                  <LuPaperclip />
                  模组资源
                </button>
                <button disabled={!!progress} onClick={() => setSourceOpen(true)}>
                  <LuBookOpen />
                  模组原文
                </button>
                {!!m.entries.length && m.system === 'dnd' && (
                  <button
                    disabled={!!progress}
                    title="从本地 D&D 5e 图鉴匹配并补全怪物、宝藏与物品、规则数据"
                    onClick={async () => {
                      const hasCandidate = m.entries.some(
                        (e) =>
                          ['怪物', '宝藏与物品', '规则'].includes(e.kind) &&
                          (!e.text.includes('【图鉴参考') || /^待补数据块/.test(e.text))
                      )
                      if (!hasCandidate) {
                        notify('没有待补全的怪物、宝藏与物品或规则条目')
                        return
                      }
                      fail('')
                      status('匹配本地 D&D 图鉴数据…')
                      try {
                        const { next, count } = await enrichDndEntries(m.entries)
                        edit({ entries: next })
                        notify(count ? `已关联并补全 ${count} 条图鉴数据` : '本地图鉴未命中可补全的新条目')
                      } catch (err) {
                        fail(err instanceof Error ? err.message : '匹配本地图鉴失败')
                      } finally {
                        status('')
                      }
                    }}
                  >
                    <LuBookMarked />
                    关联图鉴数据
                  </button>
                )}
                {!!m.entries.length && (
                  <button disabled={!!progress || !supported} onClick={() => review(true)}>
                    <LuSparkles />
                    {supported ? 'AI 二次整理' : 'D&D AI 整理暂未开放'}
                  </button>
                )}
              </div>
            </>
          )}
          {saved && !fresh && (
            <Link style={goldBtn} to={'/play?module=' + m.id}>
              <LuDices />
              开始跑团
            </Link>
          )}

          {fresh && (
            <Link
              to="/table-settings?tab=model&feature=prep"
              style={ghostBtn}
              title="AI 跑团设置"
              aria-label="AI 跑团设置"
            >
              <LuSettings />
            </Link>
          )}
          {!fresh && (
            <button
              ref={triggerRef}
              aria-expanded={more}
              aria-label="更多操作"
              onClick={() => setMore(!more)}
            >
              <LuEllipsis />
            </button>
          )}
          {more &&
            createPortal(
              <div className="prep module-actions" ref={panelRef} style={style}>
                {manage}
                {saved && (
                  <>
                    <Link style={ghostBtn} to={'/table-settings?module=' + m.id}>
                      <LuSettings />
                      提示词
                    </Link>
                  </>
                )}{' '}
                {saved && (
                  <button
                    title="删除模组"
                    aria-label="删除模组"
                    className="danger"
                    onClick={() => {
                      setMore(false)
                      setConfirmOpts({
                        title: '删除模组',
                        message: `确定永久删除模组「${m.title.trim() || '未命名模组'}」及其所有备团条目吗？该操作无法撤销。`,
                        confirmLabel: '永久删除',
                        danger: true,
                        checkboxLabel: current?.assets?.length
                          ? '同时回收本次备团创建且无其他引用的图片素材'
                          : undefined,
                        checkboxDefault: false,
                        onConfirm: (cleanup) => {
                          if (deleteModule(m.id, cleanup)) open('')
                        },
                      })
                    }}
                  >
                    <LuTrash2 />
                    删除模组
                  </button>
                )}
              </div>,
              document.body
            )}
        </header>
        <Floating
          text={progress || error || feedback}
          detail={progress || error ? <PrepMeter label={progress || error} /> : undefined}
          busy={!!progress}
          error={!!error}
          retry={error.startsWith('第 ') ? () => parse() : undefined}
          cancel={
            progress
              ? () => {
                  controller.current?.abort()
                  controller.current = null
                  status('')
                  notify('已取消')
                }
              : undefined
          }
        />
        <fieldset
          disabled={!!progress}
          key={fresh ? 'home' : (step ?? 'edit')}
          className="prep-transition"
        >
          {fresh && (
            <section className="prep-meta prep-intro prep-recent">
              <PrepArt />
              {recent ? (
                <>
                  <span className="recent-label">
                    <LuNotebookPen />
                    最近备团
                  </span>
                  <h2>{recent.title.trim() || '未命名模组'}</h2>
                  <div className="recent-info">
                    {recent.system === 'coc' ? 'CoC 7 版' : 'D&D 5e'} · {recent.entries.length}{' '}
                    个条目
                    {recent.editedAt && (
                      <time dateTime={new Date(recent.editedAt).toISOString()}>
                        {' '}
                        ·{' '}
                        {new Date(recent.editedAt).toLocaleString('zh-CN', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </time>
                    )}
                  </div>
                  <div className="row">
                    <button style={goldBtn} onClick={() => open(recent.id)}>
                      <LuBookOpen />
                      继续备团
                    </button>
                    <Link style={ghostBtn} to={'/play?module=' + recent.id}>
                      <LuDices />
                      开始跑团
                    </Link>
                  </div>
                </>
              ) : (
                <h2>编写冒险模组</h2>
              )}
            </section>
          )}
          <input
            aria-label="导入本地 PDF、TXT 或 Markdown"
            type="file"
            ref={upload}
            hidden
            accept=".pdf,.txt,.md"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void run(async (s) => importSource(await readLocal(f, status, s), f, s))
            }}
          />

          {fresh && (
            <>
              {(draft || current) &&
                (current ||
                  !!m.entries.length ||
                  !!m.source ||
                  !!m.resources?.length ||
                  !!m.localName) && (
                  <div className="prep-resume">
                    <LuNotebookPen />
                    <span>
                      自动保存 · {m.entries.length} 条 · {length} 字
                    </span>
                    <button style={ghostBtn} onClick={() => enter(resume)}>
                      继续编辑
                      <LuChevronRight />
                    </button>
                  </div>
                )}
              <div className="prep-heading">
                <h2>开始备团</h2>
                <button onClick={() => setStartAction('paste')}>
                  <LuClipboardPaste />
                  粘贴原文
                </button>
              </div>
              <div className="prep-choices">
                <button onClick={() => setStartAction('library')}
                  title="从书架导入模组 PDF 和地图" aria-description="从书架导入模组 PDF 和地图">
                  <LuLibrary /><span>从资料库选择</span><LuChevronRight />
                </button>
                <button onClick={() => setStartAction('file')} title={archiveHint} aria-description={archiveHint}>
                  <LuFileUp /><span>导入本地文件</span><LuChevronRight />
                </button>
                <button onClick={() => setNaming(true)} aria-haspopup="dialog">
                  <LuFeather /><span>新建模组</span><LuChevronRight />
                </button>
              </div>
              <div className="prep-heading story-heading">
                {story && (
                  <button
                    aria-label="返回已保存模组"
                    title="返回已保存模组"
                    onClick={() => visitStory()}
                  >
                    <LuChevronLeft />
                  </button>
                )}
                <h2>{story?.name ?? '已保存模组'}</h2>
                <button onClick={() => showStory('manage')}>
                  {story ? <LuSettings /> : <LuPlus />}
                  {story ? '管理故事集' : '创建故事集'}
                </button>
              </div>
              {(!!members.length || !!stories.length) && (
                <div className="prep-saved">
                  {!story &&
                    stories.map((s) => (
                      <button key={s.id} onClick={() => visitStory(s.id)}>
                        <LuLibrary />
                        <strong>{s.name}</strong>
                        <small>{modules.filter((x) => x.storyId === s.id).length} 个模组</small>
                        <LuChevronRight />
                      </button>
                    ))}
                  {story && !members.length && <div className="prep-empty">暂无模组</div>}
                  {members.map((x) => (
                    <button key={x.id} onClick={() => open(x.id)}>
                      {x.assets?.find((a) => a.category === '封面') ? (
                        <img
                          width={38}
                          height={48}
                          alt=""
                          src={resourceThumb(x.assets.find((a) => a.category === '封面')!)}
                        />
                      ) : (
                        <LuBookOpen />
                      )}
                      <strong>{x.title.trim() || '未命名模组'}</strong>
                      <small>
                        {x.system === 'coc' ? 'COC' : 'D&D'} · {x.entries.length} 条
                      </small>
                      <LuChevronRight />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {!fresh && shelf && !picking && (
            <PrepDialog title="模组资源" close={() => showShelf('')}>
              <ModuleShelf
                initial={shelf}
                m={m}
                choose={library}
                archive={() => {
                  showShelf('')
                  parse(true)
                }}
                canArchive={canArchive}
              />
            </PrepDialog>
          )}
          {!fresh && reviewing && (
            <ReviewDialog
              key={m.id}
              m={m}
              settings={settings}
              close={() => review(false)}
              apply={(entries) => {
                edit({ entries })
                review(false)
                notify('已应用整理结果')
              }}
            />
          )}
          {!fresh && sourceOpen && !picking && (
            <PrepDialog title={'模组原文 · ' + length + ' 字'} close={() => setSourceOpen(false)}>
              {(dismiss) => (
                <div className="note-source">
                  <div className="row">
                    {!canArchive && !m.resources?.length && !m.assets?.length && (
                      <button style={ghostBtn} onClick={library}>
                        <LuLibrary />
                        从资料库选择
                      </button>
                    )}
                    <button
                      style={ghostBtn}
                      aria-pressed={step === 'file'}
                      title={archiveHint}
                      aria-description={archiveHint}
                      onClick={() => upload.current?.click()}
                    >
                      <LuFileUp />
                      导入本地文件
                    </button>
                    {(canArchive || !!m.assets?.length) && (
                      <select
                        aria-label="图片识别方式"
                        title="本地提取、智能缩略图识别或深度原页识别"
                        value={vision}
                        onChange={(e) => setVision(e.target.value)}
                      >
                        {['本地', '智能', '深度'].map((v) => (
                          <option key={v} value={v}>
                            {v}识别
                          </option>
                        ))}
                      </select>
                    )}
                    {view === '图片素材' && (canArchive || vision !== '本地') && (
                      <button onClick={() => parse(true)}>
                        {vision === '本地' ? '提取图片' : '识别图片'}
                      </button>
                    )}
                    {!ruleSelected && (
                      <select
                        aria-label="AI 备团规则"
                        value={ruleSelected ? m.system : ''}
                        onChange={(e) => {
                          const next = e.target.value as Module['system']
                          chooseRule(m.id)
                          if (m.system !== next) edit({ system: next })
                        }}
                      >
                        <option value="" disabled>
                          选择备团规则
                        </option>
                        <option value="coc">CoC 7 版</option>
                        <option value="dnd">D&amp;D 5e</option>
                      </select>
                    )}
                    <button
                      style={{
                        ...(hasText && ruleSelected ? goldBtn : disabledBtn),
                        marginLeft: 'auto',
                      }}
                      disabled={!hasText || !ruleSelected}
                      onClick={() => {
                        parse()
                      }}
                    >
                      <LuSparkles />
                      {m.prep ? '继续解析' : 'AI 解析'}
                    </button>
                  </div>
                  <div className="row prep-tabs">
                    {['原文', '阅读', '图片素材', 'PDF 预览'].map((v) => (
                      <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
                        {v}
                        {v === '图片素材' ? ' · ' + (m.assets?.length || 0) : ''}
                      </button>
                    ))}
                  </div>
                  {view !== '原文' && view !== '阅读' ? (
                    <ArtPanel
                      m={m}
                      pdf={pdf}
                      preview={view === 'PDF 预览'}
                      update={(assets) => edit({ assets })}
                    />
                  ) : (
                    <>
                      {!!documents.length && (
                        <div className="row prep-tabs">
                          {documents.map((d) => (
                            <button
                              key={d.id}
                              aria-pressed={doc === d}
                              onClick={() => selectDocument(d.id)}
                            >
                              {d.title}
                            </button>
                          ))}
                          <button aria-pressed={!doc} onClick={() => selectDocument('')}>
                            {m.localName || '补充原文'}
                          </button>
                        </div>
                      )}
                      {m.localName?.toLowerCase().endsWith('.pdf') && !pdf && (
                        <p role="status">重新提取本地图片需再次选择文件。</p>
                      )}
                      {view === '阅读' ? (
                        <SourceReader
                          key={doc?.id ?? 'local'}
                          text={doc?.text ?? m.source ?? ''}
                          entries={m.entries}
                          inspect={(e) => {
                            dismiss()
                            setSelected(e.id)
                            setMode('编辑')
                            filter('')
                            search('')
                          }}
                        />
                      ) : (
                        <textarea
                          key={doc?.id ?? 'local'}
                          aria-label="模组原文"
                          maxLength={1000000}
                          rows={15}
                          value={doc?.text ?? m.source ?? ''}
                          placeholder="粘贴模组原文…"
                          onChange={(e) =>
                            edit(
                              doc
                                ? {
                                    documents: documents.map((d) =>
                                      d === doc ? { ...d, edited: true, text: e.target.value } : d
                                    ),
                                  }
                                : { source: e.target.value }
                            )
                          }
                        />
                      )}
                    </>
                  )}
                </div>
              )}
            </PrepDialog>
          )}
          {!fresh && (
            <>
              <Notebook
                create={createEntry}
                reuse={reuse}
                media={
                  <ModuleShelf
                    key={mode}
                    inline
                    initial={mode === '图片' ? '画廊' : '地图'}
                    m={m}
                    choose={library}
                    archive={() => parse(true)}
                    canArchive={canArchive}
                  />
                }
                key={m.id}
                m={m}
                edit={edit}
                mode={mode}
                setMode={(v) => {
                  setMode(v)
                  setSelected('')
                  search('')
                }}
                kinds={kinds}
                kind={kind}
                filter={filter}
                search={search}
                q={q}
                open={(e) => {
                  setSelected(e.id)
                  setMode('编辑')
                  filter('')
                  search('')
                }}
              />
              {mode === '编辑' && !!m.entries.length && (
                <div className="layout">
                  <select
                    className="folio-switch"
                    aria-label="切换条目"
                    value={entry?.id ?? ''}
                    onChange={(ev) => setSelected(ev.target.value)}
                  >
                    {m.entries.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.kind} · {e.name || '未命名'}
                      </option>
                    ))}
                  </select>
                  <section className="folio-index">
                    <div className="row">
                      <input
                        type="search"
                        placeholder="搜索条目"
                        aria-label="搜索条目"
                        value={q}
                        onChange={(e) => {
                          search(e.target.value)
                          setSelected('')
                        }}
                      />
                      <select
                        aria-label="筛选分类"
                        value={kind}
                        onChange={(e) => {
                          filter(e.target.value)
                          setSelected('')
                        }}
                      >
                        <option value="">全部</option>
                        {kinds.map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </div>
                    <div className="entries">
                      {visible.map((e) => (
                        <button
                          key={e.id}
                          aria-pressed={entry === e}
                          onClick={() => setSelected(e.id)}
                        >
                          <small>{e.kind}</small>
                          <span>{e.name || '未命名'}</span>
                          {e.secret && <LuLock />}
                        </button>
                      ))}
                    </div>
                  </section>
                  {!entry && (
                    <section className="prep-empty">
                      <LuPencilLine />
                      无匹配条目
                    </section>
                  )}
                  {entry && (
                    <section key={entry.id} className="prep-entry fade-in">
                      <div className="record-heading">
                        <LuPencilLine />
                        {entry.kind}档案
                        {!!sharedWith.length && (
                          <small>与其他 {sharedWith.length} 个模组同步</small>
                        )}
                      </div>
                      {!!sharedWith.length && (
                        <div className="row story-peers">
                          {sharedWith.map((peer) => (
                            <button
                              key={peer.id}
                              onClick={() => {
                                const target = peer.entries.find(
                                  (e) => storyKey(peer, e) === storyKey(m, entry)
                                )
                                if (!target) return
                                open(peer.id)
                                setSelected(target.id)
                                filter('')
                                setMode('编辑')
                              }}
                            >
                              <LuBookOpen />
                              <span>{peer.title || '未命名模组'}</span>
                              <LuChevronRight />
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="row folio-title">
                        <label>
                          分类
                          <select
                            aria-label="条目分类"
                            value={entry.kind}
                            onChange={(e) => {
                              const nextKind = e.target.value
                              const patch: Partial<Entry> = { kind: nextKind }
                              if (isDefaultEntryTemplate(m.system, entry.text)) {
                                patch.text =
                                  nextKind === '随机表' ||
                                  (m.system === 'dnd' && nextKind === '怪物') ||
                                  getEntrySections(m.system, nextKind).length
                                    ? ''
                                    : getEntryTemplate(m.system, nextKind)
                              }
                              update(patch)
                            }}
                          >
                            {Array.from(new Set([...kinds, entry.kind])).map((k) => (
                              <option key={k}>{k}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          名称
                          <input
                            aria-label="条目名称"
                            value={entry.name}
                            onChange={(e) => update({ name: e.target.value })}
                          />
                        </label>
                      </div>
                      <NoteFields
                        linkStory={reuse ? () => showStory('link') : undefined}
                        key={entry.id}
                        entry={entry}
                        m={m}
                        update={update}
                      />
                      <EntryBody
                        text={entry.text}
                        kind={entry.kind}
                        system={m.system}
                        template={getEntryTemplate(m.system, entry.kind)}
                        sections={getEntrySections(m.system, entry.kind)}
                        entries={m.entries}
                        currentId={entry.id}
                        onOpen={(target) => {
                          setSelected(target.id)
                        }}
                        change={(text) => update({ text })}
                      />
                      <div className="row">
                        <label>
                          <input
                            type="checkbox"
                            checked={!!entry.secret}
                            onChange={(e) => update({ secret: e.target.checked })}
                          />{' '}
                          主持人秘密
                        </label>
                        原文页
                        <input
                          aria-label="原文页"
                          type="number"
                          min={1}
                          value={entry.page ?? ''}
                          onChange={(e) =>
                            update({ page: Math.max(0, Math.floor(+e.target.value)) || undefined })
                          }
                        />
                        <SourceButton
                          m={m}
                          entry={entry}
                          inspect={(e) => {
                            setSelected(e.id)
                            filter('')
                            search('')
                          }}
                        />
                        <button
                          onClick={() =>
                            setConfirmOpts({
                              title: '删除条目',
                              message: `确定删除条目「${entry.name || '未命名条目'}」吗？`,
                              confirmLabel: '删除',
                              danger: true,
                              onConfirm: () => edit({ entries: removeNote(m.entries, entry.id) }),
                            })
                          }
                        >
                          <LuTrash2 />
                          删除条目
                        </button>
                      </div>
                    </section>
                  )}
                </div>
              )}
            </>
          )}
        </fieldset>
      </div>
      <TableConfirmDialog options={confirmOpts} onClose={() => setConfirmOpts(null)} />
    </PdfBinding.Provider>
  )
}
