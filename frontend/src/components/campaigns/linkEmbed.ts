import { campaigns, type ApiError } from '../../api'

export async function linkEmbed(campaignId: string | undefined, token: string) {
  const match = /^\[\[(gallery|map|book|audio|token|model):([^:\]]+)/.exec(token)
  if (!campaignId || !match) return
  try {
    await campaigns.addResource(campaignId, {
      resource_type: match[1] === 'gallery' ? 'map' : match[1],
      resource_id: match[2],
      visibility: 'gm',
    })
  } catch (error) {
    if ((error as ApiError).status !== 409)
      window.alert('内容将插入正文，但未能链接到战役。' + (error as Error).message)
  }
}
