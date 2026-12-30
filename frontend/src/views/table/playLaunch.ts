import type { Module, Session } from './store'

// A desktop request selects existing data only. It never starts a model or grants access.
export function launchChoices(hash: string, modules: Module[], sessions: Session[]) {
  const match = /^#(resume|new)=([^&]+)$/.exec(hash)
  if (!match) return
  let title: string
  try {
    title = decodeURIComponent(match[2]).trim().normalize()
  } catch {
    return
  }
  if (!title || [...title].length > 128 || /\p{Cc}/u.test(title)) return
  const named = (item: { title: string }) =>
    typeof item.title === 'string' && item.title.trim().normalize() === title
  const matches = modules.filter(named)
  const creating = match[1] === 'new'
  const candidates = creating
    ? matches.map((module) => ({ module, session: undefined }))
    : resumeChoices(modules, sessions, named)
  return { title, creating, candidates }
}

function resumeChoices(
  modules: Module[],
  sessions: Session[],
  named: (item: { title: string }) => boolean
) {
  const byId = new Map(modules.map((m) => [m.id, m]))
  return sessions.flatMap((session) => {
    const module = byId.get(session.moduleId)
    return module && (named(session) || named(module)) ? [{ module, session }] : []
  })
}

export function playLaunch(hash: string, modules: Module[], sessions: Session[]) {
  const request = launchChoices(hash, modules, sessions)
  if (!request || request.candidates.length !== 1) return
  const { module, session } = request.candidates[0]
  return session
    ? new URLSearchParams({ module: module.id, session: session.id })
    : new URLSearchParams({ module: module.id, new: '1' })
}
