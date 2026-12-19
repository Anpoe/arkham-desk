import { useEffect, useState } from 'react'
import { content } from '../../api'
import ContentEntryDetail, { type ContentTypeDefinition } from './ContentEntryDetail'

export default function TermBody({
  id,
  schemaId,
  definition,
}: {
  id: string
  schemaId: string
  definition: ContentTypeDefinition
}) {
  const [data, setData] = useState<Record<string, unknown> | null>()
  useEffect(() => {
    let active = true
    content
      .resolve(schemaId, [id])
      .then((result) => {
        const entry = result.entries[id]
        if (active) setData(entry && !entry.missing ? entry.data || null : null)
      })
      .catch(() => {
        if (active) setData(null)
      })
    return () => {
      active = false
    }
  }, [id, schemaId])
  if (data === undefined) return <>加载中…</>
  if (!data) return <span role="alert">词条加载失败，请关闭后重试。</span>
  return <ContentEntryDetail schemaId={schemaId} entry={{ data }} typeDefinition={definition} />
}
