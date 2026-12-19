import { client } from '../../api'
async function pages(
  start: number,
  end: number,
  get: (n: number) => Promise<string>,
  progress: (s: string) => void,
  signal: AbortSignal,
  allowEmpty = false
) {
  const result: string[] = []
  for (let n = start; n <= end; n++) {
    signal.throwIfAborted()
    progress('读取第 ' + n + ' 页 / ' + end)
    const text = (await get(n)).trim()
    if (text) result.push('【第' + n + '页】\n' + text)
  }
  if (!result.length && !allowEmpty)
    throw Error('没有可提取的文字，请先在资料库完成 OCR 或粘贴原文。')
  return result.join('\n\n')
}

export function readBook(
  book_id: string,
  start: number,
  end: number,
  progress: (s: string) => void,
  signal: AbortSignal
) {
  return pages(
    start,
    end,
    async (page_num) =>
      (await client.get('/books/{book_id}/page/{page_num}/text', { path: { book_id, page_num } }))
        .text,
    progress,
    signal
  )
}
export async function readLocal(file: File, progress: (s: string) => void, signal: AbortSignal) {
  if (!/\.pdf$/i.test(file.name)) {
    const text = await file.text()
    if (!text.trim()) throw Error('文件为空')
    return text
  }
  const { default: pdf, WASM_URL } = await import('../../lib/pdfjs')
  const task = pdf.getDocument({ data: await file.arrayBuffer(), wasmUrl: WASM_URL })
  try {
    const doc = await task.promise
    return await pages(
      1,
      doc.numPages,
      async (n) => {
        const page = await doc.getPage(n)
        const content = await page.getTextContent()
        page.cleanup()
        return content.items
          .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
          .join('')
      },
      progress,
      signal,
      true
    )
  } finally {
    await task.destroy()
  }
}

const STAT_OR_TABLE_CONT =
  /^(?:\||护甲等级|生命值|速度|力量|敏捷|体质|智力|感知|魅力|豁免|技能|感官|语言|挑战等级|伤害抗性|伤害免疫|状态免疫|【特性】|【动作】|【附赠动作】|【反应】|【传奇动作】|AC\b|HP\b|Speed\b|STR\b|DEX\b|CON\b|INT\b|WIS\b|CHA\b|CR\b|Actions\b|Reactions\b|Legendary\b)/i

function safeCut(text: string, limit: number): number {
  const floor = Math.max(1, Math.floor(limit * 0.55))
  const window = text.slice(floor, limit)
  // 1. Prefer blank-line boundary that does not split a stat block or Markdown table.
  let best = -1
  for (const m of window.matchAll(/\n\n/g)) {
    const pos = floor + m.index + 2
    const next = text.slice(pos, pos + 32).trimStart()
    if (!STAT_OR_TABLE_CONT.test(next)) best = pos
  }
  if (best > 0) return best
  // 2. Fallback to any newline whose following line is not a stat-block/table continuation.
  for (const m of window.matchAll(/\n/g)) {
    const pos = floor + m.index + 1
    const next = text.slice(pos, pos + 32).trimStart()
    if (!STAT_OR_TABLE_CONT.test(next)) best = pos
  }
  if (best > 0) return best
  // 3. Fallback to any newline in the window.
  const lastNl = window.lastIndexOf('\n')
  if (lastNl >= 0) return floor + lastNl + 1
  return limit
}

// Keep original page markers and avoid slicing inside stat blocks or tables when splitting.
export function sections(text: string, limit = 6000) {
  const parts: string[] = []
  let current = ''
  for (const page of text.split(/(?=^【第\d+页】)/m)) {
    if (current && current.length + page.length > limit) {
      parts.push(current)
      current = ''
    }
    const marker = page.match(/^【第\d+页】/)?.[0] ?? ''
    let rest = page
    while (rest.length > limit) {
      const cut = safeCut(rest, limit)
      parts.push(rest.slice(0, cut))
      rest = marker + rest.slice(cut)
    }
    current += rest
  }
  if (current) parts.push(current)
  return parts
}
