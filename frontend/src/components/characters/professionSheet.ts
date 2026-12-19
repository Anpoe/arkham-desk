import type { LayoutNode, SheetDocument } from './LayoutRenderer'

export interface ProfessionLabels {
  identity: string
  features: string
  classFeatures: string
  subclassFeatures: string
  options: string
  feats: string
  notes: string
  sourceBook: string
  optionName: string
  optionDescription: string
}

const professionFields = [
  'klass',
  'subclass',
  'level',
  'xp',
  'features',
  'optional_features',
  'feats',
  'additional_features',
]

/** Move the starter sheets' existing controls without changing their field definitions. */
export function professionSheetSections(document: SheetDocument | null, labels: ProfessionLabels, autoLevel = false) {
  if (
    !document ||
    !['dnd-5e-2014', 'dnd-5e-2024'].includes(document.id ?? '') ||
    !document.fields?.klass ||
    !document.fields.features
  ) {
    return { sheet: document, profession: null }
  }

  const fields = document.fields
  const moved = new Set(professionFields.filter((name) => fields[name]))
  const movedNode = (node: LayoutNode) =>
    Boolean(node.tag?.startsWith('g-') && moved.has(node.attrs?.name ?? ''))

  const prune = (node: LayoutNode): LayoutNode | null => {
    if (movedNode(node)) return null
    if (!node.children?.length) return node
    const children = node.children.flatMap((child) => prune(child) ?? [])
    if (
      children.length === node.children.length &&
      children.every((child, i) => child === node.children?.[i])
    ) {
      return node
    }
    // The heading and any handwritten labels belong to the moved field's box.
    if (!children.some(hasSheetControl)) return null
    return { ...node, children }
  }

  const strip = (layout: unknown) =>
    Array.isArray(layout) ? (layout as LayoutNode[]).flatMap((node) => prune(node) ?? []) : layout

  const section = (title: string, names: string[], style: string): LayoutNode[] => {
    const controls: LayoutNode[] = names
      .filter((name) => moved.has(name))
      .map((name) => {
        const attrs: Record<string, string> = { name }
        if (autoLevel && name === 'level') attrs.readonly = ''
        if (style !== 'identity') attrs.label = ''
        if (name === 'features') {
          attrs.featureGroup = style === 'subclass' ? 'subclassFeatures' : 'classFeatures'
        }
        return { tag: 'g-field', attrs }
      })
    if (!controls.length) return []
    return [
      {
        tag: 'section',
        attrs: { class: `profession-card profession-${style}` },
        children: [
          { tag: 'h3', children: [{ text: title }] },
          { tag: 'div', attrs: { class: 'profession-fields' }, children: controls },
          ...(autoLevel && style === 'identity' && fields.xp ? [{ experienceProgress: true }] : []),
        ],
      },
    ]
  }

  return {
    sheet: {
      ...document,
      layout_ast: strip(document.layout_ast),
      mobile_layout_ast: strip(document.mobile_layout_ast),
      layout: Array.isArray(document.layout)
        ? document.layout.flatMap((section) => {
            const key = section.fields ? 'fields' : 'rows'
            const items = section[key]
            if (!Array.isArray(items)) return [section]
            const rest = items.filter(
              (item) => !moved.has(typeof item === 'string' ? item : item?.field)
            )
            return rest.length ? [{ ...section, [key]: rest }] : []
          })
        : document.layout,
    },
    profession: {
      ...document,
      mobile_layout_ast: undefined,
      styles_css: '',
      content_types: {
        ...document.content_types,
        rule: {
          ...(document.content_types?.rule as object),
          label_plural: labels.options,
          fields: {
            name: { type: 'text', label: labels.optionName },
            description: { type: 'textarea', label: labels.optionDescription },
            source_book: { type: 'text', label: labels.sourceBook },
          },
        },
      },
      layout_ast: [
        {
          tag: 'div',
          attrs: { class: 'profession-layout' },
          children: [
            ...section(labels.identity, ['klass', 'subclass', 'level'], 'identity'),
            {
              tag: 'div',
              attrs: { class: 'profession-main' },
              children: [
                ...section(labels.classFeatures, ['features'], 'features'),
              ],
            },
            {
              tag: 'div',
              attrs: { class: 'profession-side' },
              children: [
                ...section(labels.subclassFeatures, ['features'], 'subclass'),
                ...section(labels.options, ['optional_features'], 'options'),
                ...section(labels.feats, ['feats'], 'feats'),
              ],
            },
          ],
        },
      ],
    },
  }
}

function hasSheetControl(node: LayoutNode): boolean {
  return Boolean(
    (node.tag?.startsWith('g-') && node.tag !== 'g-label') || node.children?.some(hasSheetControl)
  )
}
