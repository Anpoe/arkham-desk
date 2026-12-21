import { maskFences } from './wikiFences'

// Only expand empty cells when the delimiter count matches the header.
// Secret markers inside a cell add extra pipes and must stay intact.
export function normalizeTables(body: string) {
  if (!body.includes('||')) return body
  const { text, restore } = maskFences(body)
  const rows = text.split('\n')
  let width = 0
  for (let i = 1; i < rows.length; i++) {
    const line = rows[i].trim()
    if (/^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(line) && rows[i - 1].includes('|')) {
      width = line.replace(/^\||\|$/g, '').split('|').length
    } else if (!line.includes('|')) width = 0
    else if (
      width &&
      line.startsWith('|') &&
      line.endsWith('|') &&
      !line.includes('\\|') &&
      !/\|\|[^|\n]+\|\|/.test(line) &&
      line.split('|').length === width + 2
    ) {
      rows[i] = rows[i].replace(/\|(?=\|)/g, '| ')
    }
  }
  return restore(rows.join('\n'))
}
