import SavedActions from './SavedActions'
import { StartFrom } from '../../components/campaigns/HostStartFrom'
import { SourcePicker } from '../../components/campaigns/HostSourcePicker'
import { useAuth } from '../../context/AuthContext'
import { useUISettings } from '../../context/UISettingsContext'
import { useTranslation } from 'react-i18next'
import PrepMeter from './PrepMeter'
import {sourcePages, linkedResources} from './moduleResources'
import { finalize, collectTemplates, organizeScenes } from './finalize'
import EntryBody from './EntryBody'
import './folio.css'
import './archiveEditor.css'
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
import { useQueue } from './usePropArt'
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
import ChapterImport from './ChapterImport'
import CampaignDesk from './CampaignDesk'
import ChapterOrder from './ChapterOrder'
import ChapterProgress from './ChapterProgress'
import { chapterOrder, globalNames, statusOf } from './campaign'
import type { Story } from './story'
import { StoryEditor } from './StoryDialogs'
import { StoryPicker } from './StoryPicker'
import useStoryDrop from './useStoryDrop'
import NewModuleDialog from './NewModuleDialog'
import { reference, storyChoices, storyKey } from './story'
import PrepDialog from './PrepDialog'
import { archiveHeading, NoteFields } from './NoteFields'
import {Workshop} from './MapWorkshop'
import { Notebook } from './Notebook'
import { resolveLinks, removeNote } from './notes'
import PrepArt from './PrepArt'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams, useNavigate } from 'react-router-dom'
import Link from '../../components/ResourceLink'
import {
  LuBookOpen,
  LuBookMarked,
  LuEllipsis,
  LuPlus,
  LuSparkles,
  LuLibrary,
  LuFileUp, LuFileText,
  LuNotebookPen,
  LuChevronRight,
  LuChevronLeft,
  LuDices,
  LuSettings,
  LuTrash2,
  LuPencilLine,
  LuLock,
  LuRadio,
  LuFeather,
  LuPaperclip,
  LuClipboardPaste,
  LuScroll,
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
function cover(m: Module) {
  const image = m.assets?.find((a) => a.category === '封面')
  return image ? <img width={38} height={48} alt="" src={resourceThumb(image)} /> : <LuBookOpen />
}

function blank(): Module {
  return { id: uid(), title: '', system: 'coc', entries: [] }
}

// Only the most recently visited prep view is held in memory. Never serialize
// source documents, draft edits or a local PDF into browser history/storage.
type PrepSnapshot = {
  source?: {documentId:string}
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

  const {
    modules,
    settings,
    sessions = [],
    saveModule,
    deleteModule,
    saveSettings,
    syncBlocked,
  } = useTable()
  const [params, setParams] = useSearchParams()
  const [deployDirty,changeDeploy]=useState(false)
  const deploy=params.get('deploy')

  const [draft, setDraft] = useState<Module | null>(prior?.draft ?? null)
  const [empty, setEmpty] = useState(blank)
  const current = params.has('home')
    ? undefined
    : modules.find((x) => x.id === (params.get('module') || empty.id))
  const stories = settings?.stories ?? []
  const story = stories.find((s) => s.id === (current ? current.storyId : params.get('story')))
  const grouped = modules.filter((x) =>
    story ? x.storyId === story.id : !stories.some((s) => s.id === x.storyId)
  )
  const books = story?.campaign ? grouped.filter((x) => story.books?.includes(x.id)) : []
  const members = story?.campaign
    ? chapterOrder(
        story,
        grouped.filter((x) => !books.includes(x))
      )
    : grouped
  const [splitting, split] = useState(false)
  const startSplit = useRef(false)
  const [desk, showDesk] = useState('')
  function saveStory(next: Story, chapters?: Module[]) {
    saveSettings(
      {
        ...settings,
        stories: stories.some((s) => s.id === next.id)
          ? stories.map((s) => (s.id === next.id ? next : s))
          : [...stories, next],
      },
      chapters
    )
  }
  function importChapters(target: Story, chapters: Module[]) {
    const books = [
      ...new Set([...(target.books ?? []), ...(m.storyId === target.id ? [m.id] : [])]),
    ]
    const present = chapterOrder(
      target,
      modules.filter((x) => x.storyId === target.id && !books.includes(x.id))
    )
    const overview = [
      target.overview,
      ...chapters.flatMap((c) => c.chapterIndex?.map((o) => c.title + ' · ' + o.summary) ?? []),
    ]
      .filter(Boolean)
      .join('\n')
    saveStory(
      { ...target, books, overview, order: [...present, ...chapters].map((c) => c.id) },
      chapters
    )
    split(false)
    setSourceOpen(false)
    visitStory(target.id)
  }
  const m = draft ?? current ?? (story ? { ...empty, storyId: story.id } : empty)
  const [storyDialog, showStory] = useState<'manage' | 'reuse' | 'link' | null>(null)
  const choices = story && params.has('module') ? storyChoices(m, members) : []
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
  const supported = true
  const kinds = getPrepKinds(m.system)
  const focusLabels = getFocusLabels(m.system)
  const [mode, setMode] = useState(prior?.mode === '图片' || prior?.mode === '场景资源' ? '素材' : prior?.mode ?? '分类笔记')
  const [selected, setSelected] = useState(prior?.selected ?? '')
  const [q, search] = useState(prior?.q ?? '')
  const [kind, filter] = useState(prior?.kind ?? '人物')
  const [shelf, showShelf] = useState(prior?.shelf ?? '')
  const [error, fail] = useState('')
  const [progress, status] = useState('')
  const setProgress = status
  const [picking, setPicking] = useState(false)
  const [documentId, selectDocument] = useState(prior?.source?.documentId ?? (params.get('step') ? '' : m.documents?.[0]?.id ?? ''))
  const [feedback, notify] = useState('')
  const local = useRef<{ id: string; file: File } | null>(prior?.local ?? null)
  const pdf = local.current?.id === m.id ? local.current.file : undefined
  const documents = m.documents ?? []
  const doc = documents.find((d) => d.id === documentId)
  const sourceResources = linkedResources(m)
  const canArchive = !!pdf || sourceResources.some((r) => r.kind === 'book')
  const hasText = !!m.source?.trim() || documents.some((d) => d.text.trim())
  const length = (m.source?.length ?? 0) + documents.reduce((n, d) => n + d.text.length, 0)
  const raw = params.get('step')
  const step = raw && Object.hasOwn(steps, raw) ? (raw as Step) : null
  const fresh = !step && (!params.get('module') || !current || params.has('home'))
  const canDrop = fresh && !story && stories.length > 0 && members.length > 0
  const savedList = useStoryDrop(canDrop, (moduleId, storyId) => {
    const item = members.find((x) => x.id === moduleId)
    const target = stories.find((s) => s.id === storyId)
    if (!item || !target) return
    if (target.campaign) {
      const chapters = modules.filter((x) => x.storyId === storyId && !target.books?.includes(x.id))
      const order = chapterOrder(target, chapters).map((x) => x.id)
      saveStory({ ...target, order: [...order, moduleId] })
    }
    saveModule({ ...item, storyId }, { preserveEditedAt: true })
  })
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
  const [targetReview, target] = useState<string>()
  const [undo, remember] = useState<{ before: Module; after: Entry[] }>()
  const [sourceOpen, setSourceOpen] = useState(false)
  const booksForPreview = documents.filter(d=>!d.local)
  const [captureOpen,showCapture] = useState(false)
  function previewBook(book=booksForPreview.find(d=>d.id===documentId)??booksForPreview[0]){
    if (!book) return
    lastPrep={key:location.key,path,draft,mode,kind,selected,q,shelf,local:local.current,source:{documentId:book.id}}
    const selectedPages=sourcePages(book)
    const startPage=selectedPages?.[0]??book.first??1
    void navigate('/library/book/'+encodeURIComponent(book.id)+'?page='+startPage+'&view=page',{
      state:{sourceReturn:true,selectedPages}
    })
  }
  const navigate = useNavigate()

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
    const target = modules.find((x) => x.id === id)
    const nextStory = stories.find((s) => s.id === target?.storyId)
    if (nextStory && !nextStory.books?.includes(id)) {
      saveStory({ ...nextStory, resume: { id, at: Date.now() } })
    }
    setMode('分类笔记')
    lastPrep = undefined
    setDraft(null)
    setEmpty(blank())
    setSourceOpen(false)
    showCapture(false)
    selectDocument(target?.documents?.[0]?.id ?? '')
    local.current = null
    notify('')
    setParams(id ? { module: id } : story ? { story: story.id } : {}, {
      replace: !!current || !!step,
    })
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
    if (!items.length && !sourceResources.length) return
    void run(async (signal) => {
      const { documents: docs, warnings } = await collect(m, items, status, signal)
      signal.throwIfAborted()
      const first = items.find((r) => r.kind === 'book') ?? items[0]
      const title = m.title || first?.title || ''
      const priorBooks = sourceResources.filter((r) => r.kind === 'book')
      const addedBooks = items.filter(
        (r) =>
          r.kind === 'book' &&
          !priorBooks.some((p) => p.id === r.id && p.first === r.first && p.last === r.last)
      )
      let assets = m.assets ?? []
      let mediaWarnings: string[] = []
      if (addedBooks.length) {
        mediaWarnings = await archiveMedia(
          { ...m, title, resources: addedBooks, assets },
          undefined,
          status,
          signal,
          (nextAssets) => {
            assets = nextAssets
          }
        )
        signal.throwIfAborted()
      }
      enter('library')
      selectDocument(docs.find((d) => !d.local)?.id ?? '')
      edit({ resources: items, documents: docs, title, assets })
      showShelf('')
      setSourceOpen(mode !== '素材' && mode !== '地图' && (!!docs.length || !!m.source))
      const notes = [
        warnings.length ? '已关联文件，以下原文未读入。' + warnings.join('；') : '',
        ...mediaWarnings,
      ].filter(Boolean)
      if (notes.length) fail(notes.join('；'))
      else if (addedBooks.length) notify('已导入原文 · ' + assets.length + ' 张图片')
    })
  }
  const publicProps = current?.entries.filter(
    (e) => !e.secret && ['物品', '宝藏与物品', '人物', '怪物', '地点', '场景', '线索', '传闻与线索'].includes(e.kind)
  )
  useQueue(
    current?.id ?? '',
    '',
    JSON.stringify(publicProps?.map((e) => [e.id, e.kind, e.name, e.appearance])),
    !!publicProps?.length && !draft && !progress && !syncBlocked
  )
  const [vision, setVision] = useState('本地')
  const archived = useRef<File | null>(null)
  async function enrichDndEntries(
    entries: Entry[],
    catalog: Record<string, string> = m.templates ?? {}
  ) {
    const hasStatBlock = (value?: string) => /(护甲等级|生命值|\bAC\b|\bHP\b)/.test(value ?? '')
    const targets = entries
      .filter(
        (e) =>
          (['怪物', '人物'].includes(e.kind)
            ? !hasStatBlock(e.numbers) &&
              !hasStatBlock(e.text) &&
              !e.numbers?.trim() &&
              (!e.templateName || !catalog[e.templateName]) &&
              (e.kind === '怪物' || !!e.templateName)
            : ['宝藏与物品', '规则'].includes(e.kind)) && !e.text.includes('【图鉴参考')
      )
      .map((e) => ({
        id: e.id,
        kind: e.kind === '人物' ? '怪物' : e.kind,
        name: e.templateName || e.name,
      }))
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
    let count = 0
    const next = entries.map((e) => {
      const hit = matches[e.id]
      let text = e.text
      let tags = e.tags
      if (hit && ['怪物', '人物'].includes(e.kind)) {
        const edition = m.fidelity?.edition ?? m.title.match(/2014|2024/)?.[0]
        if (
          !edition ||
          edition === '未指定' ||
          !hit.source.includes(edition) ||
          hit.source.includes(edition === '2014' ? '2024' : '2014')
        )
          return e
      }
      if (hit) count++
      if (hit && ['怪物', '人物'].includes(e.kind))
        return {
          ...e,
          numbers: hit.text,
          statSource: '图鉴 · ' + hit.source + ' · ' + hit.name,
          text: text.replace(/^待补数据块[。：:\s]*/, ''),
          tags: [...new Set([...(e.tags ?? []), ...(hit.tags ?? [])])],
        }
      if (hit) {
        const block = `【图鉴参考 · ${hit.source}】\n${hit.text}`
        text = text.trim() ? `${text.trim()}\n\n${block}` : block
        const merged = [...new Set([...(e.tags ?? []), ...(hit.tags ?? [])])]
        if (merged.length) tags = merged
      }
      if (e.kind === '怪物' && (hit || /(护甲等级|生命值|\bAC\b|\bHP\b)/.test(text))) {
        text = text.replace(/^待补数据块[。：:\s]*/, '').trim()
      }
      return text === e.text && tags === e.tags ? e : { ...e, text, tags }
    })
    return { next, count }
  }

  function batch(chapters: Module[]) {
    if (
      !confirm(
        '将按顺序发送 ' +
          chapters.length +
          ' 章原文、全局名称索引及战役概览给备团模型，分批请求最终整理，可能计费。仅解析文字，逐章自动保存，失败后暂停。'
      )
    )
      return
    void run(async (signal) => {
      for (const [i, chapter] of chapters.entries()) {
        signal.throwIfAborted()
        try {
          await parseChapter(
            false,
            chapter,
            signal,
            '第 ' + (i + 1) + '/' + chapters.length + ' 章 · ' + chapter.title + ' · '
          )
        } catch (e) {
          throw Error(chapter.title + ' · ' + String(e))
        }
      }
      notify('已备团 ' + chapters.length + ' 章')
    })
  }
  function parse(imagesOnly = false) {
    void parseChapter(imagesOnly, m)
  }
  async function parseChapter(
    imagesOnly: boolean,
    m: Module,
    batchSignal?: AbortSignal,
    prefix = ''
  ) {
    const status = (label: string) => setProgress(prefix + label)
    if (
      !imagesOnly &&
      m.fidelity?.total &&
      !m.fidelity.draft &&
      m.fidelity.state === '资料整理中'
    ) {
      const reason = '请先在原作核验中完成页码、引用和素材检查。'
      if (batchSignal) throw Error(reason)
      fail(reason)
      return
    }
    const original = imagesOnly ? [] : sources(m)
    const reviews = proofTasks(original)
    const source =
      sourceKey(m, settings, original) +
      (story?.campaign ? JSON.stringify(story.overview ?? '') : '')
    const incompatible = !imagesOnly && m.prep && 'engine' in m.prep
    if (batchSignal && incompatible)
      throw Error('此章有不同版本的备团断点，请单独打开本章确认重新解析。')
    const resume =
      !imagesOnly && !incompatible && m.prep?.source === source ? structuredClone(m.prep) : undefined
    const job: Progress = resume ?? {
      source,
      parts: prepTasks(original),
      batches: original.length > 1 ? indexBatches(original) : [],
      indexed: 0,
      index: story?.campaign ? globalNames(members.filter((x) => x.system === m.system)) : [],
      rows: [],
      checked: 0,
      supplements: [],
      warnings: '',
      preview: [],
    }
    const { parts, batches, index, rows: batchesOfEntries, supplements } = job
    const extract =
      !batchSignal &&
      canArchive &&
      !resume &&
      (imagesOnly || archived.current !== pdf || sourceResources.some((r) => r.kind === 'book'))
    const recognize = !batchSignal && vision !== '本地' && (canArchive || !!m.assets?.length)
    const message = [
      imagesOnly ? '' : m.system === 'dnd' ? 'D&D 5e · ' : 'CoC 7 版 · ',
      story?.campaign && !imagesOnly ? '将发送本章原文、全局名称索引和战役概览。' : '',
      recognize
        ? vision === '深度'
          ? '将发送较高清图片、可用的 PDF 原页、原文片段和条目名称至视觉服务，可能计费。'
          : '将发送缩略图、原文片段和条目名称至视觉服务，可能计费。'
        : '',
      extract ? '图片将自动保存到共享地图和画廊。' : '',
      parts.length
        ? (resume
            ? '继续上次进度，已完成 ' + job.rows.length + ' 项提取。'
            : incompatible
              ? '现有断点不兼容。重新解析会替换该断点，保留已有条目。'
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
          ' 次，另按条目分批请求 AI 最终整理。断连时最多自动重试一次，拆分可能增加请求。24 小时内优先复用相同请求，其他请求可能计费。结果将追加并自动保存。'
        : '',
    ].join('')
    if (!batchSignal && (!message || !confirm(message))) return
    setSourceOpen(false)
    showShelf('')
    const execute = async (signal: AbortSignal) => {
      const entries = batchesOfEntries.flat()
      let warningsText = job.warnings
      let reused = 0
      let assets: Attachment[] = m.assets ?? []
      if (extract) {
        const warnings = await archiveMedia({ ...m, resources: sourceResources }, pdf, status, signal, (items) => {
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
        if (!batchSignal) {
          sent.current = draft
          setDraft(draft)
        }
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
          statSource: e.numbers ? '模组提取' : undefined,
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
      const unresolved: string[] = []
      // Keep an independent snapshot, including unresolved targets, for the GM.
      const raw = structuredClone(mergeParsed(entries, supplements, m.system))
      const linked = resolveLinks(imagesOnly ? m.entries : reconcile(m, []), raw, unresolved)
      const polished = imagesOnly
        ? []
        : await finalize(m, settings, linked, status, signal, unresolved)
      const { templates, rows: merged } = collectTemplates(m, polished, unresolved)
      // Only a confirmed, unused template may disappear as a standalone row.
      const retained = new Set(merged.map((e) => e.id))
      for (const original of linked) {
        if (!retained.has(original.id) && !Object.hasOwn(templates, original.name)) {
          merged.push(structuredClone(original))
          unresolved.push(original.name + ' 整理后缺少条目，已恢复原稿')
        }
      }
      if (!imagesOnly && !merged.length) throw Error('未提取到条目，请检查原文。')
      const pending = merged.filter((e) => e.kind === '待核对').length
      let all = imagesOnly ? m.entries : reconcile(m, merged)
      if (!imagesOnly && all.length) {
        all = await organizeScenes(m, settings, all, status, signal, unresolved)
      }
      if (!imagesOnly && m.system === 'dnd' && all.length) {
        try {
          status('自动关联本地 D&D 图鉴数据…')
          const { next: enriched } = await enrichDndEntries(all, templates)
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
              ...qualityIssues(original.map((p) => p.text).join('\n'), merged, all, m.system),
            ]),
          ]
      const next = {
        ...m,
        ...(story?.campaign && !imagesOnly && statusOf(m) === '未备团'
          ? { chapterStatus: '已备团' as const }
          : {}),
        title: m.title.trim() ? m.title : job.suggestedTitle || m.title,
        entries: all,
        templates,
        ...(!imagesOnly && !m.fidelity?.draft
          ? {
              fidelity: {
                ...m.fidelity,
                total: m.fidelity?.total ?? 0,
                raw: m.fidelity?.raw ?? {},
                pages: m.fidelity?.pages ?? {},
                ranges: m.fidelity?.ranges ?? [],
                history: [],
                draft: structuredClone(all),
                parserWarnings: prepReport,
                state: '存在待核对项',
              },
            }
          : {}),
        prepReport,
        prepOriginal: imagesOnly ? m.prepOriginal : raw,
        prep: imagesOnly ? m.prep : undefined,
      }
      assets = assets.map((a) => associate(next, a))
      signal.throwIfAborted()
      if (batchSignal) {
        saveModule({ ...next, assets })
        return
      }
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
        showShelf('全部')
        return
      }
      filter('')
      search('')
      setSelected(merged[0].id)
      setDraft({ ...next, assets })
      setMode('分类笔记')
      setSourceOpen(false)
    }
    if (batchSignal) await execute(batchSignal)
    else await run(execute)
  }
  const [renameId, renameModule] = useState('')
  const renaming = modules.find((x) => x.id === renameId)
  const [manageId, manageCollection] = useState('')
  const editingStory = stories.find((s) => s.id === manageId) ?? story
  const editingBooks = editingStory?.campaign ? (editingStory.books ?? []) : []
  function confirmDeleteModule(item: Module) {
    setConfirmOpts({
      title: '删除模组',
      message: `确定永久删除模组「${item.title.trim() || '未命名模组'}」及其所有备团条目吗？该操作无法撤销。`,
      confirmLabel: '永久删除',
      danger: true,
      checkboxLabel: item.assets?.length ? '同时回收本次备团创建且无其他引用的图片素材' : undefined,
      checkboxDefault: false,
      onConfirm: (cleanup) => {
        if (deleteModule(item.id, cleanup) && current?.id === item.id) open('')
      },
    })
  }
  function moduleActions(item: Module) {
    const name = item.title.trim() || '未命名模组'
    const items = [
      { label: '打开模组', icon: <LuBookOpen />, run: () => open(item.id) },
      { label: '重命名', icon: <LuPencilLine />, run: () => renameModule(item.id) },
    ]
    if (story && !story.campaign)
      items.push({
        label: '移出故事集',
        icon: <LuLibrary />,
        run: () =>
          setConfirmOpts({
            title: '移出故事集',
            message:
              '将「' + name + '」移出「' + story.name + '」？保留模组和条目，停止与本集同步。',
            confirmLabel: '确认移出',
            onConfirm: () => {
              saveModule(
                {
                  ...item,
                  storyId: undefined,
                  entries: item.entries.map((e) => ({ ...e, storyKey: uid() })),
                },
                { preserveEditedAt: true }
              )
              saveStory({
                ...story,
                order: story.order?.filter((id) => id !== item.id),
                resume: story.resume?.id === item.id ? undefined : story.resume,
              })
            },
          }),
      })
    return (
      <SavedActions
        name={name}
        items={[
          ...items,
          {
            label: '删除模组',
            icon: <LuTrash2 />,
            danger: true,
            run: () => confirmDeleteModule(item),
          },
        ]}
      />
    )
  }
  function storyActions(target: Story) {
    const title = target.campaign ? '解散长篇战役' : '删除故事集'
    return (
      <SavedActions
        name={target.name}
        items={[
          {
            label: target.campaign ? '打开长篇战役' : '打开故事集',
            icon: <LuLibrary />,
            run: () => visitStory(target.id),
          },
          {
            label: '管理故事集',
            icon: <LuSettings />,
            run: () => {
              manageCollection(target.id)
              showStory('manage')
            },
          },
          {
            label: title,
            icon: <LuTrash2 />,
            danger: true,
            run: () =>
              setConfirmOpts({
                title,
                danger: true,
                confirmLabel: target.campaign ? '确认解散' : '确认删除',
                message: target.campaign
                  ? '解散「' +
                    target.name +
                    '」？战役概览、记忆和章节顺序将被移除。原书和各章模组将独立保留。'
                  : '删除故事集「' + target.name + '」？所有模组和备团内容都会保留在已保存模组中。',
                onConfirm: () =>
                  saveSettings(
                    { ...settings, stories: stories.filter((s) => s.id !== target.id) },
                    undefined,
                    target.id
                  ),
              }),
          },
        ]}
      />
    )
  }
  const [more, setMore] = useState(false)
  const [campaignOpen, setCampaignOpen] = useState(false)
  const { hide_campaigns } = useUISettings()
  const authUser = useAuth()?.user
  const { t } = useTranslation()
  const canLinkCampaign = !hide_campaigns && authUser?.role === 'admin'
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
  const resumed = members.find((x) => x.id === story?.resume?.id)
  const lastEdit = members.reduce<Module | undefined>(
    (latest, item) => ((item.editedAt ?? 0) > (latest?.editedAt ?? 0) ? item : latest),
    undefined
  )
  const recent = !story
    ? modules[0]
    : resumed && (story.resume?.at ?? 0) >= (lastEdit?.editedAt ?? 0)
      ? resumed
      : (lastEdit ?? members.find((x) => x.chapterStatus === '进行中') ?? members[0])
  const storyResume = resumed
    ? story?.resume
    : recent
      ? { id: recent.id, at: recent.editedAt ?? 0 }
      : undefined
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
      {current && deploy && (
        <PrepDialog
          width={1440}
          title="编辑地图"
          close={() => {
            if (!deployDirty || confirm('未保存的地图修改将丢失，仍要关闭吗？')) {
              changeDeploy(false)
              setParams({ module: m.id }, { replace: true })
            }
          }}
        >
          {(() => {
            const linked = [...(m.resources ?? []), ...(m.assets ?? [])].some(
              (a) => a.kind === 'map' && a.id === deploy
            )
            const resources = linked
              ? m.resources
              : [
                  ...(m.resources ?? []),
                  { kind: 'map' as const, id: deploy, title: params.get('mapTitle') || '战斗底图' },
                ]
            return (
              <Workshop
                changed={changeDeploy}
                m={{ ...m, resources }}
                initial={deploy}
                edit={(patch) => edit({ resources, ...patch })}
              />
            )
          })()}
        </PrepDialog>
      )}
      {startAction && (
        <PrepDialog title="选择备团规则" width={420} close={() => setStartAction(null)}>
          <div className="prep-rule-options">
            <button
              style={goldBtn}
              onClick={() => {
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
          value={sourceResources}
          onClose={() => setPicking(false)}
          onConfirm={selectResources}
        />
      )}
      <div
        key={fresh ? (story?.id ?? 'home') : m.id}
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
        {splitting && (
          <ChapterImport
            m={m}
            doc={doc}
            stories={stories}
            uid={uid}
            save={importChapters}
            close={() => {
              split(false)
              setSourceOpen(true)
            }}
          />
        )}
        {story && desk && (
          <CampaignDesk
            story={story}
            initial={desk}
            members={members}
            sessions={sessions}
            save={saveStory}
            saveModule={saveModule}
            close={() => showDesk('')}
            batch={batch}
            open={(id, entry) => {
              open(id)
              if (entry) {
                setSelected(entry)
                filter('')
                setMode('编辑')
              }
            }}
          />
        )}
        {renaming && (
          <NewModuleDialog
            initial={renaming.title}
            close={(title) => {
              renameModule('')
              if (title && title !== renaming.title)
                saveModule({ ...renaming, title }, { preserveEditedAt: true })
            }}
          />
        )}
        {storyDialog === 'manage' && (
          <StoryEditor
            story={editingStory}
            stories={stories}
            modules={modules.filter((x) => !editingBooks.includes(x.id))}
            close={() => {
              manageCollection('')
              showStory(null)
            }}
            save={(name, ids, campaign) => {
              const story = editingStory
              const resume = manageId ? story?.resume : storyResume
              const id = story?.id ?? uid()
              saveStory({
                ...story,
                id,
                name,
                campaign,
                order: campaign ? [...ids] : undefined,
                resume: resume && ids.has(resume.id) ? resume : undefined,
              })
              for (const x of modules) {
                if (ids.has(x.id) && !x.storyId) saveModule({ ...x, storyId: id })
                else if (x.storyId === id && !ids.has(x.id) && !editingBooks.includes(x.id))
                  saveModule({
                    ...x,
                    storyId: undefined,
                    entries: x.entries.map((e) => ({ ...e, storyKey: uid() })),
                  })
              }
              manageCollection('')
              showStory(null)
              if (!story) visitStory(id)
            }}
          />
        )}
        {(storyDialog === 'reuse' || storyDialog === 'link') && (
          <StoryPicker
            choices={choices}
            campaign={story?.campaign}
            link={storyDialog === 'link'}
            close={() => showStory(null)}
            choose={(choice) => {
              showStory(null)
              const item = reference(choice, uid(), story?.campaign)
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
                <h1
                  className="prep-location"
                  aria-current="page"
                  style={{ margin: 0, font: 'inherit' }}
                >
                  {heading}
                </h1>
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
                {!!booksForPreview.length && (
                  <button
                    className="open-excerpt"
                    disabled={!!progress}
                    onClick={() => previewBook()}
                  >
                    <LuFileText />
                    PDF 预览
                  </button>
                )}
                {undo?.before.id === m.id && undo?.after === m.entries && (
                  <button
                    onClick={() => {
                      if (undo) {
                        edit({ entries: undo.before.entries, assets: undo.before.assets })
                        remember(undefined)
                      }
                    }}
                  >
                    撤销整理
                  </button>
                )}
                {!!m.entries.length && (
                  <button
                    disabled={!!progress || !supported}
                    onClick={() => {
                      target(undefined)
                      review(true)
                    }}
                  >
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
              AI 带团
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
                {!fresh && (
                  <button
                    style={ghostBtn}
                    disabled={!!progress}
                    onClick={() => {
                      setMore(false)
                      setSourceOpen(true)
                    }}
                  >
                    <LuBookOpen />
                    模组原文
                  </button>
                )}
                {!fresh && !!m.entries.length && m.system === 'dnd' && (
                  <button
                    style={ghostBtn}
                    disabled={!!progress}
                    title="从本地 D&D 5e 图鉴匹配并补全怪物、宝藏与物品、规则数据"
                    onClick={() => {
                      setMore(false)
                      void (async () => {
                        const hasCandidate = m.entries.some(
                          (e) =>
                            ((e.kind === '人物' && !!e.templateName) ||
                              ['怪物', '宝藏与物品', '规则'].includes(e.kind)) &&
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
                          notify(
                            count
                              ? `已关联并补全 ${count} 条图鉴数据`
                              : '本地图鉴未命中可补全的新条目'
                          )
                        } catch (err) {
                          fail(err instanceof Error ? err.message : '匹配本地图鉴失败')
                        } finally {
                          status('')
                        }
                      })()
                    }}
                  >
                    <LuBookMarked />
                    关联图鉴数据
                  </button>
                )}
                {saved && !fresh && canLinkCampaign && (
                  <button
                    style={ghostBtn}
                    type="button"
                    onClick={() => {
                      setMore(false)
                      setCampaignOpen(true)
                    }}
                  >
                    <LuScroll />
                    {t('hosting.pickOpen')}
                  </button>
                )}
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
                      confirmDeleteModule(m)
                    }}
                  >
                    <LuTrash2 />
                    删除模组
                  </button>
                )}
              </div>,
              document.body
            )}
          {campaignOpen &&
            saved &&
            createPortal(
              <SourcePicker
                id={saved.id}
                kind="module"
                onClose={() => setCampaignOpen(false)}
              />,
              document.body
            )}
        </header>
        <Floating
          text={progress || error || feedback}
          suppressed={syncBlocked && !progress && !error}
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
              {story ? (
                <>
                  <span className="recent-label">
                    <LuLibrary />
                    {story.campaign ? '长篇战役' : '故事集'}
                  </span>
                  <h2 title={story.name}>{story.name}</h2>
                  {recent && (
                    <div className="recent-info story-recent" title={recent.title}>
                      {recent.title.trim() || '未命名模组'}
                    </div>
                  )}
                  <div className="row">
                    {recent && (
                      <button style={goldBtn} onClick={() => open(recent.id)}>
                        <LuBookOpen />
                        继续备团
                      </button>
                    )}
                    <button style={ghostBtn} onClick={() => showDesk('全局资料')}>
                      <LuLibrary />
                      全局资料
                    </button>
                  </div>
                </>
              ) : recent ? (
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
                    <StartFrom id={recent.id} />
                    <Link style={ghostBtn} to={'/play?module=' + recent.id}>
                      <LuDices />
                      AI 带团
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
                <button
                  onClick={() => setStartAction('library')}
                  title="从书架导入模组 PDF 和地图"
                  aria-description="从书架导入模组 PDF 和地图"
                >
                  <LuLibrary />
                  <span>从资料库选择</span>
                  <LuChevronRight />
                </button>
                <button
                  onClick={() => setStartAction('file')}
                  title={archiveHint}
                  aria-description={archiveHint}
                >
                  <LuFileUp />
                  <span>导入本地文件</span>
                  <LuChevronRight />
                </button>
                <button onClick={() => setNaming(true)} aria-haspopup="dialog">
                  <LuFeather />
                  <span>新建模组</span>
                  <LuChevronRight />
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
                <h2>{story ? (story.campaign ? '章节列表' : '收录模组') : '已保存模组'}</h2>
                <button onClick={() => showStory('manage')}>
                  {story ? <LuSettings /> : <LuPlus />}
                  {story ? '管理故事集' : '创建故事集'}
                </button>
              </div>
              {story?.campaign && (
                <div className="row prep-tabs campaign-actions">
                  <button onClick={() => showDesk('战役记忆')}>
                    <LuNotebookPen />
                    战役记忆
                  </button>
                  <button onClick={() => showDesk('按章备团')}>
                    <LuSparkles />
                    按章备团
                  </button>
                </div>
              )}
              {!members.length && !stories.length && (
                <div
                  style={{
                    marginTop: 14,
                    padding: '28px 20px',
                    borderRadius: 10,
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    color: 'var(--text-dim)',
                    fontSize: 14,
                    lineHeight: 1.6,
                  }}
                >
                  <LuBookOpen
                    size={20}
                    aria-hidden="true"
                    style={{ color: 'var(--gold)', opacity: 0.85, flexShrink: 0 }}
                  />
                  <span>
                    {story
                      ? '当前故事集还没有收录模组。'
                      : '还没有已保存的模组，可从上方选择资料库、导入文件或新建模组开始。'}
                  </span>
                </div>
              )}
              {(!!members.length || !!stories.length) && (
                <div className="prep-saved" ref={savedList}>
                  {!story &&
                    stories.map((s) => (
                      <div key={s.id} className="saved-row" data-story-id={s.id}>
                        <button onClick={() => visitStory(s.id)}>
                          <LuLibrary />
                          <strong>{s.name}</strong>
                          <small>
                            {
                              modules.filter(
                                (x) =>
                                  x.storyId === s.id && !(s.campaign && s.books?.includes(x.id))
                              ).length
                            }{' '}
                            {s.campaign ? '章 · 长篇战役' : '个模组'}
                          </small>
                        </button>
                        {storyActions(s)}
                      </div>
                    ))}
                  {story && !members.length && <div className="prep-empty">暂无模组</div>}
                  {books.map((x) => (
                    <div key={x.id} className="saved-row">
                      <button onClick={() => open(x.id)}>
                        <LuLibrary />
                        <strong>{x.title || '整书原文'}</strong>
                        <small>原书</small>
                      </button>
                      {moduleActions(x)}
                    </div>
                  ))}
                  {story?.campaign ? (
                    <ChapterOrder
                      chapters={members}
                      reorder={(order) => saveStory({ ...story, order, resume: storyResume })}
                      render={(x, i) => (
                        <div className="chapter-row">
                          <button className="chapter-open" onClick={() => open(x.id)}>
                            <small>{i + 1}</small>
                            {cover(x)}
                            <strong title={x.title}>{x.title.trim() || '未命名模组'}</strong>
                          </button>
                          <ChapterProgress
                            chapter={x}
                            change={(chapterStatus) => {
                              if (!resumed && !lastEdit)
                                saveStory({ ...story, resume: storyResume })
                              saveModule({ ...x, chapterStatus }, { preserveEditedAt: true })
                            }}
                          />
                          <small>
                            {x.system === 'coc' ? 'COC' : 'D&D'} · {x.entries.length} 条
                          </small>
                          {moduleActions(x)}
                        </div>
                      )}
                    />
                  ) : (
                    members.map((x) => (
                      <div key={x.id} className="saved-row">
                        <button
                          data-module-id={canDrop ? x.id : undefined}
                          onClick={() => open(x.id)}
                        >
                          {cover(x)}
                          <strong>{x.title.trim() || '未命名模组'}</strong>
                          <small>
                            {x.system === 'coc' ? 'COC' : 'D&D'} · {x.entries.length} 条
                          </small>
                        </button>
                        {moduleActions(x)}
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          )}
          {!fresh && shelf && !picking && (
            <PrepDialog
              title={captureOpen ? '截取图片' : '模组资源'}
              close={() => {
                showCapture(false)
                showShelf('')
              }}
            >
              {captureOpen ? (
                <>
                  <button style={ghostBtn} onClick={() => showCapture(false)}>
                    <LuChevronLeft />
                    返回模组资源
                  </button>
                  <ArtPanel m={m} pdf={pdf} update={(assets) => edit({ assets })} />
                </>
              ) : (
                <>
                  <ModuleShelf
                    initial={shelf}
                    m={m}
                    edit={edit}
                    choose={library}
                    archive={() => parse(true)}
                    canArchive={false}
                    imageTools={
                      (canArchive || !!m.assets?.length) && (
                        <details className="source-image-tools">
                          <summary>
                            图片工具
                            <LuChevronRight />
                          </summary>
                          <div className="row">
                            {(!!pdf || !!booksForPreview.length) && (
                              <button onClick={() => showCapture(true)}>截取图片</button>
                            )}
                            <select
                              aria-label="图片识别方式"
                              title="本地提取或调用模型识别图片"
                              value={canArchive || vision !== '本地' ? vision : ''}
                              onChange={(e) => setVision(e.target.value)}
                            >
                              {(canArchive ? ['本地', '智能', '深度'] : ['', '智能', '深度']).map(
                                (v) => (
                                  <option key={v} disabled={!v} value={v}>
                                    {v ? v + '识别' : '识别方式'}
                                  </option>
                                )
                              )}
                            </select>
                            <button
                              disabled={!canArchive && vision === '本地'}
                              onClick={() => parse(true)}
                            >
                              {canArchive && vision === '本地' ? '提取图片' : '识别图片'}
                            </button>
                          </div>
                        </details>
                      )
                    }
                  />
                </>
              )}
            </PrepDialog>
          )}
          {!fresh && reviewing && (
            <ReviewDialog
              key={m.id}
              m={m}
              settings={settings}
              close={() => review(false)}
              initial={targetReview}
              locked={sessions.some((s) => s.moduleId === m.id)}
              apply={(entries, assets) => {
                remember({ before: m, after: entries })
                edit({ entries, assets })
                review(false)
                notify('已在本地应用整理结果')
              }}
            />
          )}
          {!fresh && sourceOpen && !picking && (
            <PrepDialog
              title={'模组原文 · ' + length + ' 字'}
              close={() => {
                setSourceOpen(false)
                showCapture(false)
                if (startSplit.current) {
                  startSplit.current = false
                  split(true)
                }
              }}
            >
              {(dismiss) => (
                <div className="note-source source-panel">
                  <div className="source-files">
                    {!!documents.length && (
                      <select
                        aria-label="原文来源"
                        title={doc?.title || m.localName || '补充原文'}
                        value={doc?.id ?? ''}
                        onChange={(e) => selectDocument(e.target.value)}
                      >
                        {documents.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.title}
                          </option>
                        ))}
                        <option value="">{m.localName || '补充原文'}</option>
                      </select>
                    )}
                    {!documents.length && (
                      <button onClick={library}>
                        <LuLibrary />
                        从资料库选择
                      </button>
                    )}
                    <button
                      title={archiveHint}
                      aria-description={archiveHint}
                      onClick={() => upload.current?.click()}
                    >
                      <LuFileUp />
                      导入本地文件
                    </button>
                  </div>
                  <textarea
                    key={doc?.id ?? 'local'}
                    aria-label="模组原文"
                    readOnly={!!m.fidelity?.total}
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
                  <div className="source-actions">
                    <button
                      disabled={!(doc?.text ?? m.source)?.trim()}
                      title="按当前原文创建长篇战役章节"
                      onClick={() => {
                        startSplit.current = true
                        dismiss()
                      }}
                    >
                      <LuBookMarked />
                      长模组分章
                    </button>
                    <button
                      style={hasText ? goldBtn : disabledBtn}
                      disabled={!hasText}
                      title={
                        '按主面板的 ' +
                        (m.system === 'dnd' ? 'D&D 5e' : 'CoC 7 版') +
                        ' 规则解析全部原文'
                      }
                      onClick={() => parse()}
                    >
                      <LuSparkles />
                      {m.prep && !('engine' in m.prep) ? '继续解析' : 'AI 解析'}
                    </button>
                  </div>
                </div>
              )}
            </PrepDialog>
          )}
          {!fresh && (
            <>
              <Notebook
                chooseMedia={() => showShelf('全部')}
                create={createEntry}
                reuse={reuse}
                media={{ choose: library, archive: () => parse(true), canArchive }}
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
                    <section key={entry.id} className="prep-entry archive-editor fade-in">
                      <div className="archive-head">
                        <input
                          placeholder="未命名条目"
                          title="编辑名称"
                          aria-label="条目名称"
                          value={entry.name}
                          onChange={(e) => update({ name: e.target.value })}
                        />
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
                        <button
                          type="button"
                          disabled={!!progress}
                          title="AI 整理当前条目"
                          aria-label="AI 整理当前条目"
                          onClick={() => {
                            target(entry.id)
                            review(true)
                          }}
                        >
                          <LuSparkles /> <span>AI 整理</span>
                        </button>
                      </div>
                      <div className="archive-meta">
                        <div className="archive-flags">
                          <label className="archive-secret">
                            <input
                              type="checkbox"
                              checked={!!entry.secret}
                              onChange={(e) => update({ secret: e.target.checked })}
                            />{' '}
                            <LuLock />
                            主持人秘密
                          </label>
                          {entry.kind === '事件' && (
                            <label
                              className="archive-secret"
                              title="设为全局暗线后，会集中显示在场景总台左侧「暗线」组及每幕顶部的折叠提醒中，无需复制到各个场景"
                            >
                              <input
                                type="checkbox"
                                checked={!!entry.global}
                                onChange={(e) => update({ global: e.target.checked })}
                              />{' '}
                              <LuRadio />
                              全局暗线
                            </label>
                          )}
                          <label className="archive-page-number">
                            原文页
                            <input
                              aria-label="原文页"
                              type="number"
                              min={1}
                              value={entry.page ?? ''}
                              onChange={(e) =>
                                update({
                                  page: Math.max(0, Math.floor(+e.target.value)) || undefined,
                                })
                              }
                            />
                          </label>
                          <SourceButton
                            m={m}
                            entry={entry}
                            inspect={(e) => {
                              setSelected(e.id)
                              filter('')
                              search('')
                            }}
                          />
                        </div>
                        {story?.campaign &&
                          !sharedWith.length &&
                          choices
                            .filter(
                              (c) =>
                                c.entry.kind === entry.kind &&
                                c.entry.name === entry.name &&
                                entry.name.trim()
                            )
                            .map((c) => (
                              <button
                                key={c.key}
                                onClick={() => {
                                  if (
                                    confirm(
                                      '与「' +
                                        c.title +
                                        '」的同名条目关联？将采用对方的身份和外貌，本章正文和目标保留。'
                                    )
                                  )
                                    update({
                                      storyKey: c.key,
                                      identity: c.entry.identity,
                                      appearance: c.entry.appearance,
                                    })
                                }}
                              >
                                关联同名条目 · {c.title}
                              </button>
                            ))}
                        {!!sharedWith.length && (
                          <small>
                            {story?.campaign
                              ? '跨章同步分类、名称、身份和外貌'
                              : '同步至 ' + sharedWith.length + ' 个模组'}
                          </small>
                        )}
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
                      </div>
                      <NoteFields
                        saveTemplate={(name, value) =>
                          edit({
                            templates: { ...m.templates, [name]: value },
                            entries: m.entries.map((x) =>
                              x === entry ? { ...x, numbers: '', templateName: name } : x
                            ),
                          })
                        }
                        linkStory={reuse ? () => showStory('link') : undefined}
                        key={entry.id}
                        entry={entry}
                        m={m}
                        update={update}
                      >
                        <EntryBody
                          heading={archiveHeading(entry.kind)}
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
                      </NoteFields>
                      <div className="archive-danger">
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
