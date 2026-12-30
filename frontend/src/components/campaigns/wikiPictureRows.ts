import type { Element, Root, RootContent } from 'hast'

function picture(node: RootContent) {
  return (
    node.type === 'element' &&
    (node.tagName === 'img' ||
      (node.tagName === 'a' &&
        /^grimoire-embed:(image|gallery|map)%3A/i.test(String(node.properties.href))))
  )
}

function space(node: RootContent) {
  return node.type === 'text' && !node.value.trim()
}

// Blank lines create separate paragraphs. Merge only picture-only paragraphs,
// then group adjacent pictures even when a caption shares their paragraph.
export function rehypePictureRows() {
  return (root: Root) => {
    let previous: Element | undefined
    root.children = root.children.filter((node) => {
      if (space(node)) return true
      if (
        node.type === 'element' &&
        node.tagName === 'p' &&
        node.children.every((child) => picture(child) || space(child))
      ) {
        if (previous) {
          previous.children.push(...node.children)
          return false
        }
        previous = node
      } else previous = undefined
      return true
    })

    for (const node of root.children) {
      if (node.type !== 'element' || node.tagName !== 'p') continue
      const children = node.children
      node.children = []
      for (let i = 0; i < children.length; i++) {
        const first = children[i]
        if (!picture(first)) {
          node.children.push(first)
          continue
        }
        const images = [first]
        for (let j = i + 1; j < children.length; j++) {
          if (space(children[j])) continue
          if (!picture(children[j])) break
          images.push(children[j])
          i = j
        }
        node.children.push(
          images.length === 1
            ? first
            : {
                type: 'element',
                tagName: 'span',
                properties: { className: ['wiki-picture-row'] },
                children: images.map((image) => ({
                  type: 'element',
                  tagName: 'span',
                  properties: {},
                  children: [image],
                })),
              }
        )
      }
    }
  }
}
