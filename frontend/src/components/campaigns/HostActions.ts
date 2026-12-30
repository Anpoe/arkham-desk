import { client, type Schema } from '../../api'
type View = Schema<'PlayView'>
type Command = Schema<'PlayAction'>
export type Draft = {
  note: string
  summary: string
  plan: string
  task: string
  revision: number
  when: string
}
export type Entry = {
  key: string
  raw: string
  draft: Draft
  cid: string
  sid: string
  generation: string
}
type Pending = { key: string; draftKey: string; body: Command }
const path = '/campaigns/{campaign_id}/hosting'
export const getView = (campaign_id: string) => client.get(path, { path: { campaign_id } })
const prefix = 'arkham:play-draft:'
let pageId: string | undefined

export function editorKey(data: View, sid: string) {
  // New tabs can inherit sessionStorage from their opener. Only a reload
  // keeps this document's slot. All other slots stay explicitly recoverable.
  if (!pageId) {
    const name = 'arkham:play-window'
    const nav = performance.getEntriesByType?.('navigation')[0] as
      PerformanceNavigationTiming | undefined
    try {
      pageId = (nav?.type === 'reload' && sessionStorage.getItem(name)) || crypto.randomUUID()
      sessionStorage.setItem(name, pageId)
    } catch {
      pageId = crypto.randomUUID()
    }
  }
  return [prefix.slice(0, -1), data.generation, data.actor, data.campaign_id, sid, pageId].join(':')
}

function localRows(actor: string) {
  return Object.keys(localStorage).filter((k) => k.startsWith(prefix) && k.split(':')[3] === actor)
}

export function drafts(actor: string): Entry[] {
  const values: Entry[] = []
  try {
    for (const key of localRows(actor)) {
      const [, , generation, , cid, sid] = key.split(':')
      if (!cid || !sid || sid === 'pending') continue
      const raw = localStorage.getItem(key)
      if (!raw) continue
      try {
        const draft: Draft = JSON.parse(raw)
        if (
          typeof draft.when === 'string' &&
          Number.isInteger(draft.revision) &&
          [draft.note, draft.task, draft.summary, draft.plan].every((x) => typeof x === 'string')
        )
          values.push({ key, raw, draft, cid, sid, generation })
      } catch {
        continue
      }
    }
  } catch {
    return []
  }
  return values.sort((a, b) => b.draft.when.localeCompare(a.draft.when))
}

function requests(view: View): Pending[] {
  const result: Pending[] = []
  for (const key of localRows(view.actor)) {
    const [, , generation, , cid, type, windowId] = key.split(':')
    if (type !== 'pending' || generation !== view.generation || cid !== view.campaign_id) continue
    const body: Command = JSON.parse(localStorage.getItem(key) || 'null')
    if (!body || body.actor !== view.actor || body.generation !== generation || !body.request_id)
      throw Error('pending')
    result.push({
      key,
      body,
      draftKey: [prefix.slice(0, -1), generation, view.actor, cid, body.session_id, windowId].join(
        ':'
      ),
    })
  }
  return result
}

export function hasPending(view: View) {
  return requests(view).length > 0
}

function settle(request: Pending, view: View) {
  const { key, body, draftKey } = request
  const receipt = view.receipts.find(
    (r) =>
      r.request_id === body.request_id &&
      r.action === body.action &&
      (!body.session_id || body.session_id === r.session_id)
  )
  // A later revision fences a request which never reached the server. Keep
  // the unsubmitted text in that case. Never infer success from similar text.
  if (!receipt && view.revision <= body.revision) return false
  if (receipt && body.session_id) {
    const raw = localStorage.getItem(draftKey)
    if (raw) {
      const draft: Draft = JSON.parse(raw)
      if (draft.revision === body.revision) {
        if ((body.action === 'note' || body.action === 'append') && draft.note === body.body)
          draft.note = ''
        if (body.action === 'task' && draft.task === body.body) draft.task = ''
        if (body.action === 'end' && draft.summary === body.body && draft.plan === body.plan) {
          draft.summary = ''
          draft.plan = ''
        }
        if (localStorage.getItem(draftKey) === raw) {
          if (draft.note || draft.task || draft.summary || draft.plan)
            localStorage.setItem(draftKey, JSON.stringify(draft))
          else localStorage.removeItem(draftKey)
        }
      }
    }
  }
  localStorage.removeItem(key)
  return true
}

export function reconcile(view: View): { pending?: Pending; changed: boolean; broken?: boolean } {
  try {
    const queue = requests(view)
    const remaining = queue.filter((r) => !settle(r, view))
    return { pending: remaining[0], changed: remaining.length !== queue.length }
  } catch {
    return { pending: undefined, changed: false, broken: true }
  }
}

export async function writeAction(
  view: View,
  values: Partial<Command> & { action: Command['action'] },
  retry?: Pending
) {
  const existing = requests(view)
  if (existing.length) {
    const current = await getView(view.campaign_id)
    if (
      current.actor !== view.actor ||
      current.generation !== view.generation ||
      current.campaign_id !== view.campaign_id
    )
      throw Error('changed')
    const pending = existing[0]
    // Never turn a late receipt into a second command at the newer revision.
    if (
      current.revision !== view.revision ||
      current.receipts.some((r) => r.request_id === pending.body.request_id) ||
      !retry ||
      pending.key !== retry.key
    )
      throw Error('check pending')
  }
  if (retry && !existing.some((r) => r.key === retry.key)) throw Error('already reconciled')
  const body: Command = retry?.body ?? {
    ...values,
    actor: view.actor,
    generation: view.generation,
    revision: view.revision,
    request_id: values.request_id ?? crypto.randomUUID(),
  }
  const key = retry?.key ?? editorKey(view, 'pending') + ':' + body.request_id
  localStorage.setItem(key, JSON.stringify(body))
  const response = await client
    .post(path, { path: { campaign_id: view.campaign_id }, body })
    .catch((e: unknown) => {
      const status = (e as { status?: number }).status
      if (status && status < 500) {
        if ([403, 404, 409, 410, 422].includes(status)) localStorage.removeItem(key)
        throw e
      }
      return null
    })
  const fresh = await getView(view.campaign_id)
  const receipt = fresh.receipts.find(
    (r) => r.request_id === (response?.request_id ?? body.request_id)
  )
  if (
    fresh.actor !== view.actor ||
    fresh.generation !== view.generation ||
    fresh.campaign_id !== view.campaign_id ||
    !receipt ||
    receipt.action !== body.action ||
    (response && receipt.session_id !== response.session_id) ||
    (body.session_id && receipt.session_id !== body.session_id)
  )
    throw Error('unconfirmed')
  const request = requests(view).find((x) => x.key === key)
  if (request) settle(request, fresh)
  return { fresh, receipt, recovered: !response }
}
