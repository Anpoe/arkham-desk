import { useEffect, useState } from 'react'
import { content } from '../../api'
import type { Schema } from '../../api'
import ContentEntryDetail, { type ContentTypeDefinition } from './ContentEntryDetail'
import DetailText from './DetailText'
import { ghostBtn } from './characterStyles'

export default function SubclassPreview({
  entry,
  typeDefinition,
  schemaId,
}: {
  entry: Schema<'CatalogEntry'>
  typeDefinition: ContentTypeDefinition
  schemaId: string
}) {
  const data = entry.data || {}
  const [intro, setIntro] = useState<string>()
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const ids = String(data.feature_ids || '')
  const name = entry.name
  useEffect(() => {
    let active = true
    const keys = ids
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (!keys.length) {
      setIntro('')
      return
    }
    content
      .resolve(schemaId, keys)
      .then(({ entries }) => {
        if (!active) return
        const features = keys.map((k) => entries[k]).filter((f) => f && !f.missing)
        const origin = features.find((f) => f.name === name)
        const names = new Set(features.map((f) => f.name))
        const lines = String(origin?.data?.description || '')
          .split(/\r?\n/)
          .filter((line) => !/^(出处|翻译)　/.test(line))
        // Imported introductions often end with standalone links to sibling features.
        while (lines.length && (!lines.at(-1)?.trim() || names.has(lines.at(-1)!.trim())))
          lines.pop()
        setIntro(lines.join('\n').trim())
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [ids, name, schemaId, retry])
  const [prefix, ...rest] = String(data.description || '').split(/^等级特性\s*$/m)
  const body = prefix
    .split('\n')
    .filter((line) => !/^(出处|翻译)　/.test(line))
    .join('\n')
    .trim()
  const levels = rest.join('\n').trim()
  const fields = Object.fromEntries(
    Object.entries(typeDefinition.fields || {}).filter(
      ([k]) => !/^(feature_ids|feature_names|progression_\d+|grants_\d+|grants_all)$/.test(k)
    )
  )
  return (
    <>
      {failed ? (
        <button
          type="button"
          style={ghostBtn}
          onClick={() => {
            setFailed(false)
            setRetry((n) => n + 1)
          }}
        >
          简介加载失败，重试
        </button>
      ) : intro === undefined ? (
        <span role="status">正在加载简介…</span>
      ) : null}
      <ContentEntryDetail
        schemaId={schemaId}
        entry={{
          data: {
            ...data,
            description: [
              intro || body || (intro === '' ? '暂无简介' : ''),
              ...prefix.split('\n').filter((line) => /^(出处|翻译)　/.test(line)),
            ]
              .filter(Boolean)
              .join('\n'),
          },
        }}
        typeDefinition={{ ...typeDefinition, fields }}
      />
      {levels && (
        <details style={{ margin: '6px 0 10px', fontSize: 13, lineHeight: 1.7 }}>
          <summary style={{ cursor: 'pointer', color: 'var(--text-dim)' }}>等级特性</summary>
          <DetailText
            schemaId={schemaId}
            body={levels}
            ownName={name}
            source={{ ...data, subclass: name }}
          />
        </details>
      )}
    </>
  )
}
