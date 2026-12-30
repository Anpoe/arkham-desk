import { useMemo } from 'react'
import { EditingContext, Task } from './MarkdownTask'
import ReactMarkdown, { type Components, type UrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { rehypeExtras } from './markdownExtras'
import { rehypePictureRows } from './campaigns/wikiPictureRows'
import { rehypeInlineSecrets } from './campaigns/wikiSecrets'

export default function MarkdownBody({
  children,
  components,
  urlTransform,
  wiki = false,
  source = children,
  lineOffset = 0,
  change,
}: {
  children: string
  components: Components
  urlTransform?: UrlTransform
  wiki?: boolean
  source?: string
  lineOffset?: number
  change?: (s: string) => void
}) {
  const editing = useMemo(
    () => (change ? { lines: source.split('\n'), lineOffset, change } : null),
    [change, source, lineOffset]
  )
  return (
    <EditingContext.Provider value={editing}>
      <ReactMarkdown
        components={{ ...components, input: Task }}
        remarkPlugins={[remarkGfm]}
        rehypePlugins={
          wiki ? [rehypeInlineSecrets, rehypeExtras, rehypePictureRows] : [rehypeExtras]
        }
        urlTransform={urlTransform}
      >
        {children}
      </ReactMarkdown>
    </EditingContext.Provider>
  )
}
