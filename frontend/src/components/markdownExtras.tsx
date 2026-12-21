import type { Element, ElementContent, Root } from 'hast'
import type { Components } from 'react-markdown'
import { createElement, type ReactNode, type HTMLAttributes } from 'react'

export const hasMarkdown = (s: string) =>
  /^(?:#{1,6}\s|> ?|[-*+] |\d+[.)] |\x60{3}|~~~|---$|[ \t]*(?:\|[ \t]*)?:?-{2,}:?\s*\||={3,}$|\[\^)|(?:\*[^*\n]+\*|~~.+~~|==.+==|\[.+?\]\(.+?\)|\x60[^\x60]+\x60|(?:^|\s)_{1,2}[^_]+_|https?:\/\/)/m.test(
    s
  )

export function rehypeExtras() {
  function visit(el: Element) {
    if (['pre', 'code', 'kbd', 'script', 'style'].includes(el.tagName)) return
    if (el.tagName === 'li') {
      const p = el.children.find((n) => n.type === 'element')
      const input = p?.tagName === 'p' ? p.children[0] : p
      if (input?.type === 'element' && input.tagName === 'input')
        input.properties.dataTaskLine = el.position?.start.line
    }
    if (el.tagName === 'blockquote') {
      const p = el.children.find((n) => n.type === 'element')
      const first = p?.children[0]
      const m =
        first?.type === 'text' && first.value.match(/^\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)\n?/)
      if (m && first?.type === 'text' && p?.tagName === 'p') {
        first.value = first.value.slice(m[0].length)
        const fold = !!m[2]
        el.tagName = fold ? 'details' : 'aside'
        el.properties = {
          className: ['md-callout', 'md-' + m[1].toLowerCase()],
          ...(m[2] === '+' ? { open: true } : {}),
        }
        if (!first.value && p.children.length === 1) el.children.splice(el.children.indexOf(p), 1)
        el.children.unshift({
          type: 'element',
          tagName: fold ? 'summary' : 'strong',
          properties: {},
          children: [{ type: 'text', value: m[3].trim() || m[1] }],
        })
      }
    }
    const out: ElementContent[] = []
    for (const node of el.children) {
      if (node.type === 'element') visit(node)
      if (node.type !== 'text' || !node.value.includes('==')) {
        out.push(node)
        continue
      }
      let start = 0
      for (const m of node.value.matchAll(/==([^=\n]+)==/g)) {
        out.push(
          { type: 'text', value: node.value.slice(start, m.index) },
          {
            type: 'element',
            tagName: 'span',
            properties: { className: ['md-highlight'] },
            children: [{ type: 'text', value: m[1] }],
          }
        )
        start = m.index + m[0].length
      }
      out.push({ type: 'text', value: node.value.slice(start) })
    }
    el.children = out
  }
  return (tree: Root) => {
    for (const n of tree.children) if (n.type === 'element') visit(n)
  }
}

export function decorateText(render: (text: string, key: string) => ReactNode): Components {
  const result: Components = {}
  for (const Tag of [
    'p',
    'li',
    'strong',
    'em',
    'del',
    'span',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
  ] as const) {
    const component = ({
      children,
      ...props
    }: HTMLAttributes<HTMLElement> & { node?: Element }) => {
      delete props.node
      return createElement(Tag, props, decorate(children, render))
    }
    Object.assign(result, { [Tag]: component })
  }
  return result
}
export function decorate(
  children: ReactNode,
  render?: (text: string, key: string) => ReactNode
): ReactNode {
  if (!render) return children
  return (Array.isArray(children) ? children : [children]).map((child, i) =>
    typeof child === 'string' ? render(child, String(i)) : child
  )
}
