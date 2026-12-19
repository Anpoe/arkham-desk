import { useEffect, useState } from 'react'
import { campaigns, type Schema } from '../../api'
type Hit = Schema<'ResourceSearchHit'> & { id: string; is_image: boolean }
export function useEmbedLibrary(type: string, query: string) {
  const [result, setResult] = useState<{
    type: string
    query: string
    rows: Hit[]
    error: string
  }>()
  useEffect(() => {
    if (!type) return
    let live = true
    const timer = setTimeout(
      () => {
        campaigns
          .searchResources(query, type)
          .then((data) => {
            if (live)
              setResult({
                type,
                query,
                error: '',
                rows: data.map((row) => ({
                  ...row,
                  id: type + ':' + row.resource_id,
                  is_image: type === 'gallery',
                })),
              })
          })
          .catch((e) => {
            if (live) setResult({ type, query, error: e.message, rows: [] })
          })
      },
      query ? 180 : 0
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [type, query])
  return result?.type === type && result.query === query ? result : { rows: null, error: '' }
}
