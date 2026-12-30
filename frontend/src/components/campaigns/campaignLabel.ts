import type { Schema } from '../../api'

type Campaign = Schema<'CampaignOut'>

export function systemName(c: Campaign) {
  return c.system_display_name || c.system_name
}

/** Include only fields already visible to the person choosing a destination. */
export function campaignLabel(c: Campaign, list: Campaign[]) {
  const same = list.filter((item) => item.name === c.name)
  if (same.length === 1) return c.name
  const detail = [systemName(c)]
  if (same.some((item) => item.id !== c.id && systemName(item) === systemName(c))) {
    detail.push(c.gm_title, c.next_session)
    if (c.created_at) detail.push(c.created_at.slice(0, 10))
  }
  return [c.name, ...detail].filter(Boolean).join(' · ')
}
