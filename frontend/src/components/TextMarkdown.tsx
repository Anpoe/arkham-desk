import { decorate, decorateText } from './markdownExtras'
import type { ReactNode } from 'react'
import type { CSSProperties } from 'react'
import { type Components } from 'react-markdown'
import MarkdownBody from './MarkdownBody'

const cell: CSSProperties = {
  border: '1px solid var(--border)',
  padding: '3px 6px',
  textAlign: 'left',
  verticalAlign: 'top',
}

// Text from a stranger: a GM screen's rules from a downloaded preset, a value a
// character sheet draws. react-markdown never renders raw HTML; an image is
// shown as its description rather than fetched, and a link opens in a new tab
// without telling the site where it came from.
function components(render?: (text: string, key: string) => ReactNode): Components {
  return {
    ...(render && decorateText(render)),
    img: ({ alt }) => <span>{alt}</span>,
    a: ({ href, children }) => (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ),
    table: ({ children }) => (
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', margin: '6px 0' }}>
          {children}
        </table>
      </div>
    ),
    th: ({ children, style }) => (
      <th style={{ ...cell, ...style, fontWeight: 600 }}>{decorate(children, render)}</th>
    ),
    td: ({ children, style }) => (
      <td style={{ ...cell, ...style }}>{decorate(children, render)}</td>
    ),
    p: ({ children }) => <p style={{ margin: '0 0 6px' }}>{decorate(children, render)}</p>,
    ul: ({ children }) => <ul style={{ margin: '0 0 6px', paddingLeft: 18 }}>{children}</ul>,
    ol: ({ children, start }) => (
      <ol start={start} style={{ margin: '0 0 6px', paddingLeft: 18 }}>
        {children}
      </ol>
    ),
  }
}
const COMPONENTS = components()
// Inside a titled GM panel, keep the reference headings below the panel heading.
const panelComponents: Components = {
  ...COMPONENTS,
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  h4: ({ children }) => <h4>{children}</h4>,
}

/**
 * Markdown drawn as text only: lists, emphasis and tables, never raw HTML.
 * Shared by the GM screen's reference panel and a sheet's `<g-value markdown>`.
 */
export default function TextMarkdown({
  text,
  panelHeadings = false,
  className,
  render,
  change,
}: {
  panelHeadings?: boolean
  change?: (s: string) => void
  text: string
  className?: string
  render?: (text: string, key: string) => ReactNode
}) {
  return (
    <div
      className={['sheet-markdown', className].filter(Boolean).join(' ')}
      style={{ fontSize: 13, lineHeight: 1.45 }}
    >
      <MarkdownBody
        change={change}
        components={render ? components(render) : panelHeadings ? panelComponents : COMPONENTS}
      >
        {text}
      </MarkdownBody>
    </div>
  )
}
