import { client, type Schema } from '../../api'
export type View = Schema<'PreparationView'>
export type Action = Schema<'PrepAction'>
export type Command = Partial<Action> & Pick<Action, 'action'>
export type Receipt = Schema<'PrepReceipt'>
const route = '/campaigns/{campaign_id}/hosting/preparation'
export const read = (campaign_id: string) => client.get(route, { path: { campaign_id } })
export const send = (campaign_id: string, body: Action) =>
  client.post(route, { path: { campaign_id }, body })
export const verify = (campaign_id: string, body: Action) =>
  client.post('/campaigns/{campaign_id}/hosting/preparation/verify', {
    path: { campaign_id },
    body,
  })
export type Picked = { id: string; label: string; confirmed?: boolean }
export type Draft = {
  picks?: Picked[]
  scene?: string
  person?: string
  previewId?: string
  personName?: string
  attitude?: string
  revision: number
  text?: string
  note?: string
  target?: string
  label?: string
  kind?: 'place' | 'scene'
  parent?: string
}
export function dirty(d: Draft) {
  return (
    d.text !== undefined ||
    d.label !== undefined ||
    !!d.picks?.length ||
    d.personName !== undefined ||
    d.attitude !== undefined
  )
}
export type Pending = { body: Action; draftKey: string; raw: string | null }
export function scope(v: Pick<View, 'actor' | 'generation' | 'campaign_id'>) {
  return 'arkham:preparation:' + JSON.stringify([v.actor, v.generation, v.campaign_id]) + ':'
}
export function pending(key: string) {
  const id = Object.keys(localStorage).find((k) => k.startsWith(key + 'pending:'))
  if (!id) return
  const item: Pending = JSON.parse(localStorage.getItem(id)!)
  if (
    !item.body.request_id ||
    id !== key + 'pending:' + item.body.request_id ||
    !item.draftKey.startsWith(key + 'draft:')
  )
    throw Error('invalid')
  return item
}
export function drafts(key: string) {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(key + 'draft:'))
    .map((k) => ({ id: k, value: JSON.parse(localStorage.getItem(k)!) as Draft }))
}
