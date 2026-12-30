import { useAuth } from '../context/AuthContext'
import type { campaigns, Schema } from '../api'
import Form from './CampaignResourceForm'
export type AddToCampaignItem = Pick<Schema<'ResourceAdd'>, 'resource_type' | 'resource_id'>
type Added = Awaited<ReturnType<typeof campaigns.bulkAddResources>>
export interface AddToCampaignModalProps {
  groupOnly?: boolean
  resourceTitle?: string
  items: AddToCampaignItem[]
  onClose: () => void
  onAdded: (added: Added) => void
}

export default function AddToCampaignModal(props: AddToCampaignModalProps) {
  const user = useAuth()?.user
  return (
    <Form
      key={JSON.stringify([user?.id, props.items, props.groupOnly])}
      {...props}
      actor={user?.id}
    />
  )
}
