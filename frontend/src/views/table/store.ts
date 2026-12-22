import type { Attachment, DocumentPart } from './moduleResources'
import { useOutletContext } from 'react-router-dom'
import api from '../../api/client'
export type System = 'coc' | 'dnd'
export type Entry = {
  storyKey?: string
  id: string
  kind: string
  name: string
  text: string
  facts?: { label: string; text: string; page?: number; quote?: string; related?: string[] }[]
  pages?: number[]
  quote?: string
  sources?: { bookId?: string; page?: number; quote?: string; title?: string }[]
  page?: number
  bookId?: string
  secret?: boolean
  tags?: string[]
  identity?: string
  appearance?: string
  disclosure?: string
  goal?: string
  when?: string
  order?: number
  global?: boolean
  links?: { to: string; label: string }[]
  branches?: { to: string; label: string }[]
  tint?: string
  plan?: { x: number; y: number }
  position?: { x: number; y: number }
  templateOnly?: boolean
  statSource?: string
  numbers?: string
  templateName?: string
  useCard?: boolean
  characterId?: string
}
export type Prompts = Record<string, string>
export type Module = {
  chapterStatus?: '未备团' | '已备团' | '进行中' | '已完成'
  chapterIndex?: import('./campaign').Outline[]
  campaignLog?: string
  campaignAdvice?: string
  storyId?: string
  editedAt?: number
  pdfRef?: import('./PdfBinding').PdfRef
  prepReport?: string[]
  prepOriginal?: Entry[]
  prep?: import('./prepProgress').Progress
  id: string
  title: string
  system: System
  templates?: Record<string, string>
  entries: Entry[]
  resources?: Attachment[]
  assets?: Attachment[]
  documents?: DocumentPart[]
  localName?: string
  source?: string
  bookId?: string
  memo?: string
  prompts?: Prompts
}
export type Actor = {
  id: string
  name: string
  stats: Record<string, number>
  persona?: string
  items: string[]
  link?: {
    id: string
    name: string
    stats: Record<string, number>
    items: string[]
    persona?: string
    sections: Record<string, string>
  }
  memory?: string
}
export type Turn = {
  role: 'user' | 'assistant' | 'system'
  text: string
  speaker?: string
  witnesses?: string[]
  privateTo?: string
  before?: State
  note?: boolean
  favorite?: boolean
}
export type State = {
  actors: Actor[]
  scene: string
  time: string
  discoveries?: Record<
    string,
    {
      stage: string
      time: string
      turn: number
      method: string
      holders: string[]
      evidence: string[]
      kind: string
      text: string
    }[]
  >
  npcMemory?: Record<string, string>
  summary?: string
  known: Entry[]
  goals: string[]
}
export type Mode = 'solo' | 'assist' | 'party'
export type Investigation = {
  pins?: string[]
  positions?: Record<string, { x: number; y: number }>
  edges?: { from: string; to: string; label: string; note: string }[]
}
export type Session = {
  investigation?: Investigation
  parentId?: string
  branchAt?: number
  exampleLength?: number
  id: string
  moduleId: string
  title: string
  mode: Mode
  state: State
  turns: Turn[]
  [key: string]: unknown
}
export type Settings = {
  stories?: import('./story').Story[]
  global?: Prompts
  coc?: Prompts
  dnd?: Prompts
  presets?: Record<string, Prompts>
}
export type Library = {
  modules: Module[]
  sessions: Session[]
  settings: Settings
  revision: number
}
export type Table = Library & {
  saveModule(m: Module, options?: { preserveEditedAt?: boolean }): void
  deleteModule(id: string, cleanup?: boolean): boolean
  saveSession(s: Session): void
  deleteSession(id: string): void
  saveSettings(s: Settings, chapters?: Module[]): void
}
export function useTable() {
  return useOutletContext<Table>()
}
export const defaults: Prompts = {
  主持人设定: '忠于模组和玩家的选择，保持人物动机与事件因果一致。不要替玩家决定行动或情绪。',
  叙事文风: '以具体的动作和感官细节描写环境。让人物有各自的声音。',
  带团风格: '在需要玩家决定时停下。',
  人物扮演: '根据人物的经历、动机和已知信息回应，保留隐瞒与误解的可能。',
  规则执行: '只在结果存在不确定性且会影响剧情时检定。',
  队友表现: '依据各自性格参与，给玩家留出判断和行动的空间。',
  输出规范: '不重复玩家的输入。',
  禁止事项: '不要提前揭露秘密，不要在每次回复末尾机械列出选项。',
  自定义补充: '',
  信息披露: '标准',
  叙事篇幅: '适中',
  剧情节奏: '适中',
  规则严格度: '适中',
  剧情自由度: '灵活模组',
  恐怖程度: '适中',
  队友主动性: '适中',
  叙事人称: '第二人称',
  行动建议: '按需显示',
}
export function mergePrompts(...layers: (Prompts | undefined)[]) {
  const result = { ...defaults }
  for (const layer of layers)
    for (const [k, v] of Object.entries(layer ?? {}))
      if (v.trim() && Object.hasOwn(defaults, k)) result[k] = v.trim()
  return result
}
// Associate effective settings with the loaded library, without persisting inherited values.
const scopes = new WeakMap<Module, Settings>()
export function bindSettings(m: Module, s: Settings) {
  scopes.set(m, s)
  return m
}
function payload(m: Module) {
  const s = scopes.get(m)
  return {
    module: { id: m.id, title: m.title, system: m.system, entries: m.entries },
    prompts: mergePrompts(s?.global, s?.[m.system], m.prompts),
  }
}
export type EntityName = { standalone?: boolean; kind: string; name: string; aliases: string[] }
type StageInfo = { warnings?: string[]; cached?: boolean }
function prepPayload(m: Module) {
  const entries = m.entries.map((item) => {
    const entry = { ...item }
    delete entry.characterId
    delete entry.useCard
    delete entry.sources
    return entry
  })
  const story = scopes.get(m)?.stories?.find((s) => s.id === m.storyId && s.campaign)
  return {
    prep_protocol: 'baseline-3',
    module: { id: m.id, title: m.title, system: m.system, entries },
    prompts: {},
    ...(story?.overview ? { campaign: story.overview.slice(0, 6000) } : {}),
  }
}
export async function indexModule(m: Module, text: string, index: EntityName[]) {
  return (await api.post('/table/prep-index', { ...prepPayload(m), text, index })) as StageInfo & {
    entities: EntityName[]
  }
}
export async function proofModule(m: Module, text: string, index: EntityName[]) {
  return (await api.post('/table/prep-proof', { ...prepPayload(m), text, index })) as StageInfo & {
    exposures: { ref: number; disclosure: string }[]
    additions: (Omit<Entry, 'id' | 'text'> & { quote: string })[]
  }
}
export type PrepFocus = 'all' | 'world' | 'mechanics' | 'play'
export async function parseModule(
  m: Module,
  text: string,
  index: EntityName[] = [],
  focus: PrepFocus = 'all'
) {
  const result = (await api.post('/table/parse', {
    ...prepPayload(m),
    text,
    index,
    focus,
  })) as {
    entries: Entry[]
    suggestedTitle?: string
    interrupted?: boolean
    warnings?: string[]
    cached?: boolean
  }
  return result
}
export async function reviewModule(
  m: Module,
  instruction: string,
  text: string,
  signal?: AbortSignal
) {
  const result = (await api.post(
    '/table/review',
    { ...prepPayload(m), instruction, text },
    { signal }
  )) as {
    changes: (Partial<Entry> & { id: string; mergeInto?: string })[]
    warnings?: string[]
  }
  return result
}
export async function act(
  m: Module,
  s: Session,
  input: string,
  action: 'play' | 'query' | 'companion',
  actorId?: string,
  cards: Record<string, import('./sheet').Card> = {},
  signal?: AbortSignal
) {
  const turns = s.turns
    .filter((t) => !t.note)
    .map(({ role, text, speaker, privateTo, witnesses }) => ({
      role,
      text,
      speaker,
      privateTo,
      witnesses,
    }))
  const sheets: Record<string, unknown> = {}
  const actors = s.state.actors.map(({ link, ...actor }) => {
    if (link) {
      const c = cards[link.id]
      if (!c) throw Error('角色卡尚未同步，请稍后重试或重新绑定')
      sheets[actor.id] = {
        schema: c.schema_ref,
        data: c.data,
        computed: c.computed,
        entries: c.entries,
      }
    }
    return actor
  })
  const request = payload(m)
  if (m.entries.some((e) => e.useCard || e.templateName)) {
    const { playEntries } = await import('./npc')
    const { characters } = await import('../../api')
    request.module.entries = await playEntries(m, (id) => characters.get(id))
  }
  return (await api.post(
    '/table/act',
    {
      sessionId: s.id,
      sheets,
      ...request,
      session: { turns, mode: s.mode, state: { ...s.state, actors } },
      input,
      action,
      actorId,
    },
    { signal }
  )) as { turns: Turn[]; state: State }
}
