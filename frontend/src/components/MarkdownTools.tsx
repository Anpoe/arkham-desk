import { useTranslation } from 'react-i18next'
import {
  LuBold,
  LuItalic,
  LuStrikethrough,
  LuHeading,
  LuList,
  LuQuote,
  LuHighlighter,
  LuListChecks,
  LuTable,
  LuMessageSquareText,
  LuChevronsUpDown,
} from 'react-icons/lu'
import { iconBtn } from './campaigns/wikiShared'

const tools = [
  [LuBold, 'bold', '**'],
  [LuItalic, 'italic', '*'],
  [LuStrikethrough, 'strikethrough', '~~'],
  [LuHighlighter, 'highlight', '=='],
  [LuHeading, 'heading', '## '],
  [LuList, 'bulletList', '- '],
  [LuListChecks, 'tasks', '- [ ] '],
  [LuQuote, 'quote', '> '],
  [LuTable, 'table', 'table'],
  [LuMessageSquareText, 'callout', '> [!NOTE] '],
  [LuChevronsUpDown, 'fold', '> [!NOTE]- '],
] as const
const labels = {
  highlight: ['高亮', 'Highlight'],
  tasks: ['任务清单', 'Checklist'],
  table: ['表格', 'Table'],
  callout: ['提示块', 'Callout'],
  fold: ['折叠块', 'Collapsible callout'],
}

export function formatSelection(
  el: HTMLTextAreaElement,
  mark: string,
  change: (s: string) => void,
  zh: boolean
) {
  const s = el.value
  let a = el.selectionStart,
    b = el.selectionEnd
  const lines = mark.endsWith(' ') || mark === 'table'
  if (lines) {
    a = a ? s.lastIndexOf('\n', a - 1) + 1 : 0
    const end = s.indexOf('\n', b)
    b = end < 0 ? s.length : end
  }
  const selected = s.slice(a, b)
  let insert = mark + selected + mark,
    start = a + mark.length,
    end = start + selected.length
  if (lines) {
    const rows = selected.split('\n')
    const remove = rows.every((r) => r.startsWith(mark))
    insert = rows.map((r) => (remove ? r.slice(mark.length) : mark + r)).join('\n')
    if (mark.startsWith('> [!'))
      insert = mark + (zh ? '提示' : 'Note') + '\n' + rows.map((r) => '> ' + r).join('\n')
    if (mark === 'table')
      insert =
        (selected ? selected + '\n\n' : '') +
        (zh ? '| 项目 | 说明 |' : '| Item | Details |') +
        '\n| --- | --- |\n|   |   |\n'
    start = end = a + insert.length - (mark === 'table' ? 8 : 0)
    if (selected && !mark.startsWith('> [!') && mark !== 'table') start = a
  }
  const next = s.slice(0, a) + insert + s.slice(b)
  if (el.maxLength >= 0 && next.length > el.maxLength) return
  change(next)
  requestAnimationFrame(() => {
    el.focus()
    el.setSelectionRange(start, end)
  })
}

export default function MarkdownTools({
  target,
  change,
  compact = false,
}: {
  target?: { current: HTMLTextAreaElement | null }
  change: (s: string) => void
  compact?: boolean
}) {
  const { t, i18n } = useTranslation()
  const zh = i18n?.language?.startsWith('zh') ?? false
  return (
    <>
      {tools.map(([Icon, key, mark]) => {
        const label =
          key in labels ? labels[key as keyof typeof labels][zh ? 0 : 1] : t('wiki.' + key)
        return (
          <button
            key={key}
            type="button"
            style={compact ? undefined : iconBtn}
            title={label}
            aria-label={label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              const el =
                target?.current ??
                e.currentTarget.parentElement?.parentElement?.querySelector('textarea')
              if (el && !el.disabled && !el.readOnly) formatSelection(el, mark, change, zh)
            }}
          >
            <Icon size={compact ? 15 : 14} />
          </button>
        )
      })}
    </>
  )
}
