import {
  LuLibrary,
  LuSwords,
  LuMap,
  LuImages,
  LuUser,
  LuMusic,
  LuBox,
  LuSearch,
  LuTags,
  LuHeart,
  LuScroll,
  LuUsers,
  LuNotebookPen,
  LuDices,
  LuTrophy,
  LuShield,
} from 'react-icons/lu'
import type { Schema } from '../api'
import { guestScopeOf } from './guestScope'
import { showArmoryNav } from '../utils/armory'

// One entry creates the desktop link, phone link and visibility/sort row.
export const icons = {
  library: LuLibrary,
  armory: LuSwords,
  maps: LuMap,
  gallery: LuImages,
  tables: LuDices,
  tokens: LuUser,
  audio: LuMusic,
  models: LuBox,
  search: LuSearch,
  tags: LuTags,
  favorites: LuHeart,
  campaigns: LuScroll,
  characters: LuUsers,
  prep: LuNotebookPen,
  play: LuDices,
  leagues: LuTrophy,
  armies: LuShield,
}
export type Section = keyof typeof icons
export const sections = Object.keys(icons) as Section[]
type UI = Partial<Schema<'UISettingsResponse'>>
export function hidden(settings: UI, id: Section) {
  if (legacySections.has(id)) return Boolean(settings[('hide_' + id) as keyof UI])
  if (settings.sidebar_hidden) return settings.sidebar_hidden.includes(id)
  return id === 'gallery'
    ? !!settings.hide_maps
    : ['characters', 'prep', 'play'].includes(id) && !!settings.hide_campaigns
}
export function visibleSections(
  settings: UI,
  user: Parameters<typeof guestScopeOf>[0],
  armoryBooks?: number | null
) {
  const scope = guestScopeOf(user)
  return sidebarOrder(settings.sidebar_order).filter((id) => {
    if (hidden(settings, id)) return false
    if (scope) return groupOf(id) === (scope === 'wargame' ? 'wargaming' : 'roleplaying')
    if (groupOf(id) === 'table') return user?.role === 'admin'
    if (id === 'armory')
      return showArmoryNav({
        hidden: false,
        armoryBooks: armoryBooks ?? undefined,
        isAdmin: user?.role === 'admin',
      })
    return true
  })
}
export function sidebarOrder(saved: string[] = []) {
  // Insert newly independent links beside their former parent in old layouts.
  saved = [...saved]
  for (const [parent, ...children] of [
    ['maps', 'gallery'],
    ['gallery', 'tables'],
    ['campaigns', 'characters'],
  ]) {
    if (saved.includes(parent))
      saved.splice(saved.indexOf(parent) + 1, 0, ...children.filter((id) => !saved.includes(id)))
  }
  if (saved.length && !saved.some((id) => ['search', 'tags', 'favorites'].includes(id))) {
    const original = saved.filter((id) => legacySections.has(id))
    const boundary = original[6]
    saved.splice(
      boundary ? saved.indexOf(boundary) : saved.length,
      0,
      'search',
      'tags',
      'favorites'
    )
  }
  return [...new Set([...saved, ...sections])].filter((id): id is Section =>
    sections.some((section) => section === id)
  )
}

export type NavRoute = Section
export const customLabels: Partial<Record<Section, string>> = { prep: '备团', play: 'AI 带团' }
export const legacySections = new Set([
  'library',
  'armory',
  'maps',
  'tokens',
  'audio',
  'models',
  'campaigns',
  'leagues',
  'armies',
])
export function groupOf(id: Section) {
  if (id === 'prep' || id === 'play') return 'table'
  if (id === 'search' || id === 'tags' || id === 'favorites') return 'discovery'
  if (id === 'campaigns' || id === 'characters') return 'roleplaying'
  if (id === 'armies' || id === 'leagues') return 'wargaming'
  return 'content'
}

// Keep adjacent wargaming links under one heading even after cross-group moves.
export function sidebarGroups<T extends NavRoute>(order: T[]) {
  const groups: { kind: ReturnType<typeof groupOf>; ids: T[] }[] = []
  for (const id of order) {
    const kind = groupOf(id)
    const last = groups[groups.length - 1]
    if (last?.kind === kind) last.ids.push(id)
    else groups.push({ kind, ids: [id] })
  }
  return groups
}
