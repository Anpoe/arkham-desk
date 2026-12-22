import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { CATEGORY_ORDER, CATEGORY_LABELS, categoryLabel } from '../../constants'
import { toTitleCase } from '../../utils'
import { categoryDepth } from './folderTree'
import { categoryFolderName, type ShelfNode } from './shelfTree'
import type { SystemCategorySectionProps } from './SystemCategorySection'

export const shelfPath = (node: ShelfNode) =>
  node.path ? node.category + '/' + node.path : node.category

// Custom category names come from disk. Keep the slug in links so changing
// the UI language doesn't break a saved location.
export function useShelfLabel() {
  const { t, i18n } = useTranslation()
  return (node: ShelfNode, system: SystemCategorySectionProps['system']) => {
    if (node.path) return toTitleCase(node.name)
    if (system.is_one_page) return t('systemDetail.books')
    const cat = node.category
    if (CATEGORY_LABELS[cat] || i18n.exists('categories.' + cat))
      return t('categories.' + cat, { defaultValue: categoryLabel(cat) })
    return categoryFolderName(node, categoryDepth(system)) || toTitleCase(cat)
  }
}

export default function useShelfDirectory(shelf: Record<string, ShelfNode>, enabled: boolean) {
  const { pathname, search } = useLocation()
  const params = new URLSearchParams(search)
  const path = enabled ? params.get('shelf') || null : null
  const directory = useMemo(() => {
    const nodes = new Map<string, ShelfNode>()
    const groups: { path: string; count: number }[] = []
    const categories = [
      ...CATEGORY_ORDER,
      ...Object.keys(shelf)
        .filter((c) => !CATEGORY_ORDER.includes(c))
        .sort(),
    ].filter((cat) => shelf[cat])
    function visit(node: ShelfNode) {
      const path = shelfPath(node)
      nodes.set(path, node)
      if (node.direct) groups.push({ path, count: node.direct })
      Object.values(node.folders).forEach(visit)
    }
    for (const cat of categories) visit(shelf[cat])
    return {
      nodes,
      categories,
      groups: { groups, total: groups.reduce((sum, g) => sum + g.count, 0) },
    }
  }, [shelf])
  function href(target: string | null) {
    const next = new URLSearchParams(params)
    if (target) next.set('shelf', target)
    else next.delete('shelf')
    return pathname + (next.size ? '?' + next.toString() : '')
  }
  return { ...directory, path, active: path ? directory.nodes.get(path) : undefined, href }
}
