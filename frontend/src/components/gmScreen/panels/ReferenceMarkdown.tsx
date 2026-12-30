import TextMarkdown from '../../TextMarkdown'
export default function ReferenceMarkdown({ text }: { text: string }) {
  return <TextMarkdown text={text} panelHeadings />
}
