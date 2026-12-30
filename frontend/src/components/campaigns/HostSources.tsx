import './hostPlay.css'
import { client, type Schema } from '../../api'
export type Item = Schema<'Origin'>
export const context = () => client.get('/campaigns/hosting/recent')
export const read = (campaign_id: string) =>
  client.get('/campaigns/{campaign_id}/hosting/origins', { path: { campaign_id } })
export const overview = (id: string) => '/campaigns/' + id + '/overview'
export const reader = (id: string, page: number) =>
  '/library/book/' + encodeURIComponent(id) + '?page=' + page
export type Props = { id: string; page?: number; kind?: 'book' | 'module'; onClose: () => void }
