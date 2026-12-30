import { mediaUrl } from '../../api'
import type { Attachment } from './moduleResources'
export function assetSrc(a: Attachment) {
  return mediaUrl(
    a.id.startsWith('draft-')
      ? '/table/media/draft/' + encodeURIComponent(a.id)
      : '/maps/' + encodeURIComponent(a.id) + '/file'
  )
}

export function splitSceneSections(text: string): { label?: string; body: string }[] {
  const cleaned = text.replace(/(^|\r?\n)【第\s*\d+\s*页】\s*/g, '$1').trim()
  if (!cleaned) return []
  const parts = cleaned.split(/\r?\n(?=【[^】\n]{1,32}】)/)
  return parts
    .map((part) => {
      const m = part.match(/^【([^】\n]{1,32})】\s*/)
      return m ? { label: m[1], body: part.slice(m[0].length).trim() } : { body: part.trim() }
    })
    .filter((p) => p.body)
}

type DisclosureRow =
  { kind: 'rule'; grade: string; condition: string; result: string } | { kind: 'text'; raw: string }

export function parseDisclosureRows(text: string): DisclosureRow[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((raw) => {
      const m = raw.match(/^\[([^\]]+)\]\s*(.+?)\s*→\s*(.+)$/)
      if (m) {
        return { kind: 'rule', grade: m[1].trim(), condition: m[2].trim(), result: m[3].trim() }
      }
      return { kind: 'text', raw }
    })
}
