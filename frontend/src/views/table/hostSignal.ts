import { tableEvents } from '../../api/client'

// Only invalidate the local view. Each window verifies its own grant with the server.
const name = 'arkham-host-changed'

export function signalHostChange() {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    const channel = new BroadcastChannel(name)
    channel.postMessage('changed')
    channel.close()
  } catch {
    // Restricted storage contexts still recheck on focus and on every turn.
  }
}

export function listenForHostChanges(refresh: () => void) {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    const channel = new BroadcastChannel(name)
    channel.onmessage = refresh
    return () => channel.close()
  } catch {
    return
  }
}

// The stream carries no game data. Polling and focus checks remain a fallback.
export function watchTable(branch: string, refresh: () => void) {
  const controller = new AbortController()
  let timer: number | undefined
  async function listen() {
    const { signal } = controller
    let retry = 5000
    try {
      const response = await tableEvents(branch, signal)
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) return
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (!signal.aborted) {
        const chunk = await reader.read()
        if (chunk.done) { retry = 500; break }
        buffer += decoder.decode(chunk.value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        if (lines.includes('data: changed')) refresh()
      }
    } catch {
      // A backgrounded phone may lose the stream.
    } finally {
      if (!signal.aborted) timer = window.setTimeout(listen, retry)
    }
  }
  void listen()
  return () => { controller.abort(); window.clearTimeout(timer) }
}
