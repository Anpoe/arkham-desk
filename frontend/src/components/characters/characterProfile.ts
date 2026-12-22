import type { LayoutNode, SheetDocument } from './LayoutRenderer'

interface Labels {
  spellTitle: string
  temporaryMax: string
  temporaryMaxHint: string
  knownLanguages: string
  languageChoices: string
  linkedArmor: string
  languages: string
}

const CHARACTER_2014 = 'dnd-5e-2014'
const linkedValue = (name: string, label: string, condition: string): LayoutNode => ({
  tag: 'g-if',
  attrs: { test: condition },
  children: [
    {
      tag: 'div',
      attrs: { class: 'profile-language-summary' },
      children: [
        { tag: 'span', children: [{ text: label }] },
        { tag: 'g-value', attrs: { name, readonly: '' } },
      ],
    },
  ],
})

const hasField = (node: LayoutNode, name: string): boolean =>
  node.attrs?.name === name || Boolean(node.children?.some((child) => hasField(child, name)))

function className(node: LayoutNode, name: string): boolean {
  return node.attrs?.class?.split(/\s+/).includes(name) ?? false
}

function addClass(node: LayoutNode, name: string): LayoutNode {
  return {
    ...node,
    attrs: { ...node.attrs, class: [node.attrs?.class, name].filter(Boolean).join(' ') },
  }
}

function swap2014Pages(tabs: LayoutNode[], mobile: boolean): LayoutNode[] {
  if (mobile) {
    const visibleTabs = tabs.filter((tab) => {
      const section = tab.children?.[0]
      const field = section?.children?.[0]
      return !(
        tab.tag === 'g-tab' &&
        tab.children?.length === 1 &&
        section?.children?.length === 1 &&
        field?.tag === 'g-field' &&
        field.attrs?.name === 'notes'
      )
    })
    const pages = visibleTabs.map((tab) =>
      tab.children?.some((child) => className(child, 'personality'))
        ? {
            ...tab,
            attrs: { ...tab.attrs, title: tab.attrs?.title === '背景' ? '性格' : 'Personality' },
            children: tab.children.map((child) =>
              className(child, 'personality') ? addClass(child, 'profile-personality-grid') : child
            ),
          }
        : tab
    )
    const combat = pages.find((tab) => tab.attrs?.title === '战斗')
    const overview = pages.find((tab) => tab.attrs?.title === '概览')
    const skills = pages.find((tab) => tab.attrs?.title === '技能')
    if (!combat || !overview || !skills) return pages
    const trait = (node: LayoutNode) =>
      hasField(node, 'racial_traits') || hasField(node, 'species_traits')
    const death = (node: LayoutNode) => hasField(node, 'death_success_1')
    const stats =
      overview.children?.filter((node) =>
        ['hp_current', 'armor_class'].some((key) => hasField(node, key))
      ) ?? []
    const pair = overview.children?.find(death)
    const split = pair && className(pair, 'pair') && pair.children?.some(death)
    const dice = split
      ? (pair.children
          ?.filter((node) => !death(node))
          .map((node) => addClass(node, 'battle-dice')) ?? [])
      : []
    const saves = split
      ? (pair.children?.filter(death).map((node) => addClass(node, 'battle-death')) ?? [])
      : pair
        ? [pair]
        : []
    const order = ['概览', '性格', '技能', '战斗', '法术']
    return pages
      .map((tab) => {
        if (tab === overview)
          return {
            ...tab,
            children: tab.children?.flatMap((node) => (death(node) ? [] : [node])),
          }
        if (tab === skills)
          return {
            ...tab,
            children: [...(tab.children ?? []), ...(combat.children?.filter(trait) ?? [])],
          }
        if (tab === combat) {
          const statNodes = stats.map((node) =>
            addClass(
              {
                ...node,
                children: node.children?.filter(
                  (child) => !className(child, 'ac-parts') && child.tag !== 'h3'
                ),
              },
              'battle-stat'
            )
          )
          const hpIndex = statNodes.findIndex((node) => hasField(node, 'hp_current'))
          if (hpIndex >= 0) statNodes.splice(hpIndex + 1, 0, ...dice)
          else statNodes.push(...dice)
          return {
            ...tab,
            combatPage: true,
            children: [
              ...statNodes,
              ...saves,
              { battleControls: true },
              ...(tab.children?.filter((node) => !trait(node)) ?? []),
            ],
          }
        }
        return tab
      })
      .sort((a, b) => order.indexOf(a.attrs?.title ?? '') - order.indexOf(b.attrs?.title ?? ''))
  }
  const overview = tabs.find((tab) => tab.children?.some((child) => className(child, 'page-one')))
  const details = tabs.find((tab) => tab.children?.some((child) => className(child, 'page-two')))
  const overviewPage = overview?.children?.find((child) => className(child, 'page-one'))
  const detailsPage = details?.children?.find((child) => className(child, 'page-two'))
  const overviewRight = overviewPage?.children?.find((child) => className(child, 'col-right'))
  const overviewLeft = overviewPage?.children?.find((child) => className(child, 'col-left'))
  const detailsRight = detailsPage?.children?.find((child) => className(child, 'p2-right'))
  const personality = overviewRight?.children?.find((child) => className(child, 'personality'))
  if (
    !overview ||
    !details ||
    !overviewPage ||
    !detailsPage ||
    !overviewLeft ||
    !overviewRight ||
    !detailsRight ||
    !personality
  ) {
    return tabs
  }
  const training = overviewLeft.children?.find((child) => hasField(child, 'languages'))
  return tabs.map((tab) => {
    if (tab === overview) {
      const overviewColumns = overviewPage.children?.map((column) => {
        if (column === overviewLeft) {
          return { ...column, children: column.children?.filter((child) => child !== training) }
        }
        if (column === overviewRight) {
          const remaining = column.children?.filter((child) => child !== personality) ?? []
          return {
            ...column,
            children: training ? [training, ...remaining] : remaining,
          }
        }
        return column
      })
      return {
        ...tab,
        attrs: { ...tab.attrs, title: details.attrs?.title ?? 'Details' },
        children: tab.children?.map((child) =>
          child === overviewPage ? { ...child, children: overviewColumns } : child
        ),
      }
    }
    if (tab === details) {
      return {
        ...tab,
        attrs: { ...tab.attrs, title: overview.attrs?.title ?? 'Personality' },
        children: tab.children?.map((child) =>
          child === detailsPage
            ? {
                ...child,
                children: child.children?.map((column) =>
                  column === detailsRight
                    ? {
                        ...column,
                        children: [
                          addClass(personality, 'profile-personality-grid'),
                          ...(column.children ?? []),
                        ],
                      }
                    : column
                ),
              }
            : child
        ),
      }
    }
    return tab
  })
}

export function arrangeCharacterProfile(document: SheetDocument | null, labels: Labels) {
  if (!document || ![CHARACTER_2014, 'dnd-5e-2024'].includes(document.id ?? '')) return document
  const languages = document.fields?.languages
  const hasPicker = languages?.type === 'content_list'
  const patch = (node: LayoutNode, mobile: boolean): LayoutNode => {
    if (hasPicker && node.tag === 'g-field' && node.attrs?.name === 'languages') {
      return {
        tag: 'div',
        attrs: { class: 'profile-language-picker' },
        children: [
          linkedValue('cn_linked_languages', labels.knownLanguages, "cn_linked_languages != ''"),
          linkedValue('cn_language_choices', labels.languageChoices, 'cn_language_choices > 0'),
          { ...node, attrs: { ...node.attrs, label: '' } },
        ],
      }
    }
    if (!node.children?.length) return node
    const children = node.tag === 'g-tabs' ? swap2014Pages(node.children, mobile) : node.children
    const patched = children.map((child) => patch(child, mobile))
    if (mobile && node.tag === 'g-tabs') {
      const combat = patched.find((tab) => tab.combatPage)?.children
      const casting = patched.flatMap((tab) => tab.children ?? []).find((n) => n.mobileCasting)
      const slots = casting?.children?.filter(
        (n) => n.attrs?.test === 'is_caster' && n.children?.some((c) => c.spellSlots)
      )
      if (combat && casting && slots?.length) {
        casting.children = casting.children?.filter((n) => !slots.includes(n))
        combat.splice(combat.findIndex((n) => n.battleControls) + 1, 0, {
          castingControls: true,
          slotsOnly: true,
          children: slots,
        })
      }
    }
    if (
      node.tag === 'g-tab' &&
      patched.some((child) => className(child, 'cast-summary') && hasField(child, 'is_caster'))
    ) {
      const controls = patched.filter(
        (child) => className(child, 'cast-summary') || child.attrs?.test === 'is_caster'
      )
      return {
        ...node,
        children: [
          {
            castingControls: true,
            mobileCasting: mobile,
            children: controls.flatMap((child) => {
              if (mobile && className(child, 'cast-summary')) {
                const fields =
                  child.children
                    ?.flatMap((n) => (n.attrs?.test === 'is_caster' ? (n.children ?? []) : [n]))
                    .filter((n) => !className(n, 'caster-toggle')) ?? []
                const stats = fields.filter((n) => className(n, 'cast-stats'))
                if (stats.length)
                  return [
                    { ...child, children: fields.filter((n) => !stats.includes(n)) },
                    { ...child, children: stats },
                  ]
              }
              return className(child, 'cast-summary')
                ? {
                    ...child,
                    children: child.children?.filter((part) => !className(part, 'caster-toggle')),
                  }
                : child
            }),
          },
          ...patched.filter(
            (child) => !controls.includes(child) && child.attrs?.test !== 'not is_caster'
          ),
        ],
      }
    }
    if (
      node.tag === 'section' &&
      className(node, 'box') &&
      children.some((child) => className(child, 'slot') || className(child, 'slots')) &&
      hasField(node, 'slots_1_total')
    ) {
      return { ...node, spellSlots: true, children: patched }
    }
    if (children.some((child) => child.tag === 'g-field' && child.attrs?.name === 'spells')) {
      // The spell list owns the preparation counter so it follows the class.
      return {
        ...node,
        children: patched
          .filter((child) => !hasField(child, 'prepared_count'))
          .map((child) =>
            child.tag === 'h3' ? { ...child, children: [{ text: labels.spellTitle }] } : child
          ),
      }
    }
    if (
      !mobile &&
      node.tag === 'ul' &&
      className(node, 'lines') &&
      hasField(node, 'strength_save_prof')
    ) {
      return addClass({ ...node, children: patched }, 'profile-saves')
    }
    if (
      document.fields?.hp_max_temp &&
      className(node, mobile ? 'hp-grid' : 'hp-max') &&
      hasField(node, 'hp_max') &&
      !hasField(node, 'hp_max_temp')
    ) {
      const temporary: LayoutNode = {
        tag: 'label',
        attrs: { class: 'hp-cell hp-limit-temp', title: labels.temporaryMaxHint },
        children: [
          { tag: 'span', attrs: { class: 'tiny' }, children: [{ text: labels.temporaryMax }] },
          { tag: 'g-field', attrs: { name: 'hp_max_temp', label: '', variant: 'compact' } },
        ],
      }
      if (mobile) {
        patched.splice(children.findIndex((child) => hasField(child, 'hp_max')) + 1, 0, temporary)
        return addClass({ ...node, children: patched }, 'hp-four')
      }
      return addClass(
        {
          ...node,
          children: [
            { tag: 'div', attrs: { class: 'hp-limit-base' }, children: patched },
            temporary,
          ],
        },
        'hp-limits'
      )
    }
    const armorControls = children.some((child) =>
      child.children?.some((label) =>
        label.children?.some(
          (field) => field.attrs?.field === 'armor_training' || field.attrs?.name === 'armor_light'
        )
      )
    )
    const armorSummary =
      hasPicker && armorControls
        ? [linkedValue('cn_linked_armor', labels.linkedArmor, "cn_linked_armor != ''")]
        : []
    if (className(node, 'box')) {
      const languageIndex = children.findIndex(
        (child) => child.tag === 'g-field' && child.attrs?.name === 'languages'
      )
      const heading = children.find((child) => className(child, 'box-caption'))
      if (languageIndex > 0 && heading) {
        const rows: LayoutNode[] = []
        for (let index = 0; index < children.length; index++) {
          const child = children[index]
          if (child === heading) continue
          const next = children[index + 1]
          if (
            className(child, 'tiny') &&
            (next?.tag === 'g-field' || (next && className(next, 'opts')))
          ) {
            rows.push({
              tag: 'div',
              attrs: {
                class:
                  index + 1 === languageIndex
                    ? 'profile-training-row profile-training-languages'
                    : 'profile-training-row',
              },
              children: [patched[index], patched[index + 1]],
            })
            index++
          } else {
            rows.push(patched[index])
          }
        }
        return addClass(
          {
            ...node,
            trainingCard: hasPicker,
            children: [addClass(heading, 'profile-training-title'), ...armorSummary, ...rows],
          },
          'profile-training'
        )
      }
    }
    return { ...node, children: [...armorSummary, ...patched] }
  }
  const layout = (nodes: unknown, mobile: boolean) =>
    Array.isArray(nodes) ? (nodes as LayoutNode[]).map((node) => patch(node, mobile)) : nodes
  return {
    ...document,
    fields: hasPicker
      ? {
          ...document.fields,
          languages: { ...languages, allow_freeform: false, catalog_label: labels.languages },
        }
      : document.fields,
    layout_ast: layout(document.layout_ast, false),
    mobile_layout_ast: layout(document.mobile_layout_ast, true),
  }
}
