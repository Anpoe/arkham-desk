export const sections = [
  'library',
  'armory',
  'maps',
  'tokens',
  'audio',
  'models',
  'campaigns',
  'leagues',
  'armies',
] as const
export type Section = (typeof sections)[number]

export function sidebarOrder(saved: string[] = []) {
  return [...new Set([...saved, ...sections])].filter((id): id is Section =>
    sections.some((section) => section === id)
  )
}

export const discoveryIndex = 6
export type NavRoute = Section | 'gallery' | 'characters' | 'search' | 'tags' | 'favorites'

// Keep adjacent wargaming links under one heading even after cross-group moves.
export function sidebarGroups<T extends NavRoute>(order: T[]) {
  const groups: { kind: 'content' | 'roleplaying' | 'wargaming'; ids: T[] }[] = []
  for (const id of order) {
    const kind =
      id === 'campaigns' || id === 'characters'
        ? 'roleplaying'
        : id === 'armies' || id === 'leagues'
          ? 'wargaming'
          : 'content'
    const last = groups[groups.length - 1]
    if (last?.kind === kind) last.ids.push(id)
    else groups.push({ kind, ids: [id] })
  }
  return groups
}
