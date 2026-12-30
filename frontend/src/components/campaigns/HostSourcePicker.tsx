import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import AddToCampaignModal from '../AddToCampaignModal'

import { Picker } from './HostTarget'
import type { Props } from './HostSources'
export function SourcePicker({
  id,
  page = 1,
  kind = 'book',
  resourceTitle,
  onClose,
}: Props & { resourceTitle?: string }) {
  const user = useAuth()?.user
  const [legacy, setLegacy] = useState(false)
  if (kind === 'book' && (legacy || user?.role !== 'admin'))
    return (
      <AddToCampaignModal
        key={user?.id}
        groupOnly={legacy}
        resourceTitle={resourceTitle}
        items={[{ resource_type: 'book', resource_id: id }]}
        onClose={onClose}
        onAdded={onClose}
      />
    )
  if (!user) return null
  return (
    <Picker
      key={[user.id, id, page].join('/')}
      actor={user.id}
      id={id}
      page={page}
      kind={kind}
      onClose={onClose}
      legacy={() => setLegacy(true)}
    />
  )
}
