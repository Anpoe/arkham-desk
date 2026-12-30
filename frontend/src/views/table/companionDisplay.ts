import type { Actor, Turn } from './store'

function parts(t: Turn) {
  if (t.companion) return { ...t.companion }
  // Older team replies stored speech and an optional proposal in a single line.
  const split = /(?:^|\s)提议[：:]\s*(.+)$/s.exec(t.text)
  return { speech: split ? t.text.slice(0, split.index).trim() : t.text, intent: split?.[1] ?? '', gesture: '' }
}

const normalized = (text: string) => text.normalize('NFKC').replace(/[\s「」“”"。！？，、.!?,]/g, '')

// Project an old exchange for display only. Indices, journal anchors, favorites and
// private recipients must survive a reload and a branch rewind unchanged.
export function companionDisplay(turns: Turn[], actors: Pick<Actor, 'name' | 'id'>[]): Turn[] {
  const aliases = new Map<string, string | null>()
  for (const a of actors) {
    const name = a.name.trim()
    for (const key of new Set([name, name.split(/[·•・\s]/)[0]])) {
      if (key) aliases.set(key, aliases.has(key) ? null : a.id)
    }
  }
  const names = [...aliases.keys()].sort((a, b) => b.length - a.length)
  const rows = turns.map(t => t.speakerId && t.role === 'assistant' ? { ...t, companion: parts(t) } : t)
  for (const [i, dm] of rows.entries()) {
    if (dm.role !== 'assistant' || dm.speakerId || dm.privateTo || dm.speaker || dm.note) continue
    const voices: Turn[] = []
    for (let j = i + 1; rows[j]?.role === 'assistant' && rows[j].speakerId; j++) {
      if (!rows[j].privateTo && !turns[j].companion) voices.push(rows[j])
    }
    if (!voices.length) continue
    const paragraphs = dm.text.split(/\n+/)
    const keep = paragraphs.filter(line => {
      const text = line.trim()
      const name = names.find(n => text.startsWith(n))
      if (!name) return true
      const id = aliases.get(name)
      const possible = voices.filter(v => v.speakerId === id)
      const tail = text.slice(name.length).trim()
      const quote = /^[：:]\s*[「“"](.+)[」”"]$/.exec(tail)
      if (quote) return !possible.some(v => normalized(v.companion!.speech) === normalized(quote[1]))
      if (possible.length !== 1 || !/^(凑|靠近|走到|挪|点头|摇头|抬|低下头|望|看向|端详|皱眉|转身|伸手|瞥|笑|叹气)[^。！？：「」“”]{0,120}[。！？]?$/.test(tail)) return true
      const voice = possible[0]
      if (voice.companion!.gesture) return true
      voice.companion!.gesture = text
      voice.text = text + '\n' + voice.text
      return false
    })
    if (keep.length !== paragraphs.length) rows[i] = { ...dm, text: keep.join('\n\n') }
  }
  return rows
}

// Older saves kept reissuing a proposal even after the conversation moved on.
// Use the last settled public reply, without changing the journal or rewind state.
export function teamCardActors(actors: Actor[], turns: Turn[]): Actor[] {
  const suggestion = '建议 · '
  if (!actors.some(a => a.task?.startsWith(suggestion))) return actors
  const last = turns.findLastIndex((t, i) => {
    const kind = turns[i - 1]?.hostKind
    return t.role === 'assistant' && !t.speakerId && !t.privateTo && !t.note &&
      kind !== 'query' && kind !== 'recap'
  })
  const proposed = new Map<string, string>()
  if (last >= 0) {
    for (let i = last + 1; i < turns.length; i++) {
      const t = turns[i]
      if (t.role !== 'assistant' || !t.speakerId) break
      if (!t.privateTo && !t.note && t.companion?.intent)
        proposed.set(t.speakerId, suggestion + t.companion.intent)
    }
  }
  return actors.map(a => a.task?.startsWith(suggestion) && (a.away || proposed.get(a.id) !== a.task)
    ? { ...a, task: undefined }
    : a)
}

// A saved host response remains one journal entry. Its visible pieces share
// the original bookmark, while search targets the exact piece that matched.
export function conversationRows(turns: Turn[]) {
  const rows: { turn: Turn; index: number; anchor: string }[] = []
  const push = (index: number) => rows.push({ turn: turns[index], index, anchor: String(index) })
  for (let i = 0; i < turns.length; i++) {
    const dm = turns[i]
    if (dm.role !== 'assistant' || dm.speakerId || dm.speaker || dm.privateTo || dm.note) {
      push(i)
      continue
    }
    const paragraphs = dm.text.split(/\n+/).filter(p => p.trim())
    const inserts = new Map<number, number[]>()
    let next = i + 1
    for (; next < turns.length; next++) {
      const mate = turns[next]
      if (mate.role !== 'assistant' || !mate.speakerId || mate.privateTo || mate.note || mate.companion?.action) break
      let at = mate.afterParagraphs
      if (at === undefined) {
        // Legacy saves: only move an adjacent public line when an NPC's
        // opening question echoes something the companion actually said.
        const speech = mate.companion?.speech ?? ''
        at = paragraphs.findIndex(p => {
          const quote = /^[^：:\n]{1,40}[：:]\s*[「“"](?:只有|才|就|仅仅|仅|足足)([^？?！!。，,]{2,16})[？?]/.exec(p.trim())
          return !!quote && speech.includes(quote[1])
        })
      }
      if (!Number.isInteger(at) || at < 0 || at > paragraphs.length) break
      const bucket = inserts.get(at) ?? []
      bucket.push(next)
      inserts.set(at, bucket)
    }
    if (!inserts.size) {
      push(i)
      continue
    }
    let start = 0
    let piece = 0
    function host(end: number) {
      if (start === end) return
      const turn = { ...dm, text: paragraphs.slice(start, end).join('\n\n') }
      if (end < paragraphs.length) {
        delete turn.propIds
        delete turn.propPreviews
      }
      rows.push({ turn, index: i, anchor: piece++ ? i + '-' + start : String(i) })
      start = end
    }
    for (const at of [...inserts.keys()].sort((a, b) => a - b)) {
      host(at)
      for (const j of inserts.get(at)!) push(j)
    }
    host(paragraphs.length)
    if (!piece && (dm.propIds?.length || dm.propPreviews?.length)) push(i)
    i = next - 1
  }
  return rows
}
