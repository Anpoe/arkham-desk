import type { LayoutNode, SheetDocument } from './LayoutRenderer'

export const ADVENTURE_LOG_KEY = '_adventure_log'
export interface AdventureEntry {
  id: string
  title: string
  body: string
}
export interface Adventure {
  campaign_id?: string
  id: string
  number: number | null
  title: string
  entries: AdventureEntry[]
}
export interface AdventureLog {
  version: 1
  manual_order?: boolean
  loot: string
  adventures: Adventure[]
}

export function readAdventureLog(value: unknown): AdventureLog {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { version: 1, loot: '', adventures: [] }
  const log = value as Partial<AdventureLog>
  return {
    version: 1,
    ...(log.manual_order === true ? { manual_order: true } : {}),
    loot: typeof log.loot === 'string' ? log.loot : '',
    adventures: Array.isArray(log.adventures)
      ? log.adventures
          .filter(
            (item) =>
              item &&
              typeof item.id === 'string' &&
              (item.number == null || (Number.isSafeInteger(item.number) && item.number > 0))
          )
          .map((item) => ({
            ...item,
            number: item.number ?? null,
            title: typeof item.title === 'string' ? item.title : '',
            entries: Array.isArray(item.entries)
              ? item.entries.filter(
                  (entry) =>
                    entry &&
                    typeof entry.id === 'string' &&
                    typeof entry.title === 'string' &&
                    typeof entry.body === 'string'
                )
              : [],
          }))
      : [],
  }
}

const financialNames =
  /^(?:coins?|cash|assets|treasure|treasured[_ ]possessions|equipment|wealth|money|currency|cp|sp|ep|gp|pp|spending[_ ]level|装备|钱币|金钱|珍贵之物|财宝|现金|资产|财富|铜币|银币|银金币|金币|铂金币|消费水平)$/i

/** Relocate the existing controls, keeping their data keys and all calculations. */
export function adventureSheetSections(document: SheetDocument | null) {
  if (!document) return { sheet: null, wealth: null }
  const names = new Set(
    Object.entries(document.fields ?? {})
      .filter(
        ([name, field]) =>
          financialNames.test(field.label ?? '') ||
          (financialNames.test(name) && (!/^(cp|sp|ep|gp|pp)$/i.test(name) || !field.label))
      )
      .map(([name]) => name)
  )
  const cocInventory = new Set<string>()
  if (document.id === 'call-of-cthulhu-7e') {
    for (const key of ['gear', 'fellow_investigators']) {
      if (document.fields?.[key]) {
        cocInventory.add(key)
        names.add(key)
      }
    }
  }
  if (!names.size) return { sheet: document, wealth: null }
  const seedNames = new Set(names)
  const text = (node: LayoutNode): string => node.text ?? (node.children ?? []).map(text).join('')
  const references = (node: LayoutNode): string[] => [
    ...(node.tag?.startsWith('g-')
      ? [node.attrs?.name, node.attrs?.over].filter((name): name is string => Boolean(name))
      : []),
    ...(node.children ?? []).flatMap(references),
  ]
  const selected = new Set<LayoutNode>()
  const collect = (nodes: LayoutNode[]): LayoutNode[] =>
    nodes.flatMap((node) => {
      const fields = references(node)
      const heading =
        node.attrs?.title ??
        (node.children ?? [])
          .filter((child) => /^(h[1-6]|legend)$/.test(child.tag ?? ''))
          .map(text)
          .join('')
          .trim()
      const group =
        fields.some((name) => seedNames.has(name)) &&
        ((['section', 'fieldset', 'g-section'].includes(node.tag ?? '') &&
          (financialNames.test(heading) || fields.every((name) => cocInventory.has(name)))) ||
          /(?:^|\s)(coins|wealth)(?:\s|$)/.test(node.attrs?.class ?? ''))
      const field =
        node.tag?.startsWith('g-') && seedNames.has(node.attrs?.name ?? node.attrs?.over ?? '')
      if (group || field) {
        selected.add(node)
        fields.forEach((name) => names.add(name))
        return [node]
      }
      return collect(node.children ?? [])
    })
  const desktop = Array.isArray(document.layout_ast) ? (document.layout_ast as LayoutNode[]) : []
  const mobile = Array.isArray(document.mobile_layout_ast)
    ? (document.mobile_layout_ast as LayoutNode[])
    : []
  const desktopWealth = collect(desktop)
  const mobileWealth = collect(mobile)
  if (
    document.fields?.mount &&
    ['dnd-5e-2014', 'dnd-5e-2024'].includes(document.id ?? '') &&
    mobileWealth.length &&
    !mobileWealth.some((block) => references(block).includes('mount'))
  ) {
    const coins = mobileWealth.findIndex((block) => references(block).includes('gp'))
    mobileWealth.splice(coins + 1, 0, {
      tag: 'section',
      attrs: { class: 'box adventure-mount' },
      children: [{ tag: 'g-field', attrs: { name: 'mount' } }],
    })
  }
  const moved = (node: LayoutNode): boolean =>
    selected.has(node) || Boolean(node.children?.some(moved))
  const control = (node: LayoutNode): boolean =>
    Boolean(node.tag?.startsWith('g-') && (node.attrs?.name || node.attrs?.over)) ||
    Boolean(node.children?.some(control))
  const prune = (nodes: LayoutNode[]): LayoutNode[] =>
    nodes.flatMap((node) => {
      if (selected.has(node)) return []
      if (!node.children) return [node]
      const children = prune(node.children)
      if (moved(node) && !children.some(control)) return []
      return [{ ...node, children }]
    })
  // Keep the schema's outer styling scope while relocating its original blocks.
  const frame = (original: LayoutNode[], blocks: LayoutNode[]): LayoutNode[] | undefined =>
    blocks.length
      ? original.length === 1 && original[0].tag === 'div'
        ? [{ ...original[0], children: blocks }]
        : blocks
      : undefined
  const layout = Array.isArray(document.layout)
    ? document.layout.flatMap((raw) => {
        const section = raw as {
          fields?: (string | { field?: string })[]
          rows?: (string | { field?: string })[]
        }
        const key = section.fields ? 'fields' : 'rows'
        const original = section[key]
        if (!original) return [raw]
        const fields = original.filter(
          (item) => !names.has(typeof item === 'string' ? item : (item?.field ?? ''))
        )
        return fields.length ? [{ ...section, [key]: fields }] : []
      })
    : document.layout
  const sheet = {
    ...document,
    layout,
    ...(Array.isArray(document.layout_ast)
      ? { layout_ast: prune(document.layout_ast as LayoutNode[]) }
      : {}),
    ...(Array.isArray(document.mobile_layout_ast)
      ? { mobile_layout_ast: prune(document.mobile_layout_ast as LayoutNode[]) }
      : {}),
  }
  const wealth: SheetDocument = {
    ...document,
    layout_ast: frame(desktop, desktopWealth),
    mobile_layout_ast: frame(mobile, mobileWealth),
    layout: [{ fields: [...names] }],
  }
  return { sheet, wealth }
}
