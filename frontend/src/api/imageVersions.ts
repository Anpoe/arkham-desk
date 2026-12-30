// A crop keeps its library ID. Update both new URLs and previews already mounted,
// including previews in another window without reloading the user's session.
type SavedImage = { id: string; digest: string; covers?: [string, string][] }
const versions = new Map<string, string>()
const paths: Record<string, string> = {
  campaign: 'campaigns',
  book: 'books',
  audio: 'audio',
  system: 'systems',
}
const channel =
  typeof window !== 'undefined' && window.BroadcastChannel
    ? new window.BroadcastChannel('arkham-image-edits')
    : null

export function currentImage(src: string) {
  if (!versions.size) return src
  const match =
    /^\/api\/(maps|campaigns|books|audio|systems)\/([^/?]+)\/(file|page|thumbnail|banner|artwork|cover)(?:[/?#]|$)/.exec(
      src
    )
  if (!match || (match[1] !== 'maps' && ['file', 'page'].includes(match[3]))) return src
  const digest = versions.get(match[1] + '/' + match[2])
  if (!digest) return src
  const url = new URL(src, 'https://arkham.invalid')
  url.searchParams.set('edit', digest)
  return url.pathname + url.search + url.hash
}

function apply({ id, digest, covers }: SavedImage) {
  versions.set('maps/' + encodeURIComponent(id), digest)
  for (const [kind, key] of covers ?? []) {
    if (Object.hasOwn(paths, kind))
      versions.set(paths[kind] + '/' + encodeURIComponent(key), digest)
  }
  for (const img of Array.from(document.images)) {
    const src = img.getAttribute('src')
    if (!src) continue
    const next = currentImage(src)
    if (next !== src) img.src = next
  }
}
if (channel) channel.onmessage = (event) => apply(event.data)

export function imageSaved(result: SavedImage) {
  apply(result)
  channel?.postMessage(result)
}
