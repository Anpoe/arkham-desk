import UpgradeDetails from './UpgradeDetails'
import GrantFollowups from './GrantFollowups'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LuCheck, LuPlus } from 'react-icons/lu'
import { content, type Schema } from '../../api'
import { ghostBtn } from './characterStyles'

type Row = { _ref?: string; _customOf?: string }
type Item = Schema<'CatalogEntry'>
type Props = {
  types?: Record<string, unknown>
  schema: string
  confirmed: boolean
  amount: number
  family: string
  data: Record<string, unknown>
  prior: string[]
  onChange?: (name: string, value: unknown) => void
  children: (ready: boolean) => ReactNode
}

async function options(schema: string, family: string, feat: boolean) {
  const all: Item[] = []
  for (let page = 1; ; page++) {
    const result = await content.browse(schema, feat ? 'feat' : 'rule', {
      page,
      page_size: 100,
      filters: { upgrade_option: family, ...(feat ? {} : { category: 'optionalfeature' }) },
    })
    const batch = result.entries || []
    all.push(...batch)
    if (!batch.length || all.length >= (result.total ?? 0)) return all
  }
}

export default function UpgradeOptions({
  schema,
  types,
  family,
  confirmed,
  amount,
  data,
  prior,
  onChange,
  children,
}: Props) {
  const { t } = useTranslation()
  const style = family.startsWith('FS:')
  const feat = style && schema === 'dnd-5e-2024'
  const field = feat ? 'feats' : 'optional_features'
  const rows: Row[] = Array.isArray(data[field]) ? data[field] : []
  const [items, setItems] = useState<Item[]>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let dead = false
    options(schema, family, feat).then(
      (list) => {
        if (!dead) setItems(list)
      },
      (e) => {
        if (!dead) setError(String(e))
      }
    )
    return () => {
      dead = true
    }
  }, [schema, family, feat, attempt])
  const selected = (id: string) => rows.some((row) => row._ref === id || row._customOf === id)
  const picked =
    items?.filter((item) => selected(item.entry_id) && !prior.includes(item.entry_id)) || []
  const missing = items?.length === 0
  return (
    <>
      {error || missing ? (
        <div role="alert">
          {error || t('upgrade.missing')}{' '}
          <button
            style={ghostBtn}
            onClick={() => {
              setError('')
              setItems(undefined)
              retry((x) => x + 1)
            }}
          >
            {t('upgrade.retry')}
          </button>
        </div>
      ) : !items ? (
        <span role="status">{t('upgrade.loading')}</span>
      ) : (
        <>
          <div className="upgrade-pick-count" role="status">
            {t('upgrade.picked', { current: picked.length, total: amount })}
          </div>
          <div className="upgrade-options">
            {items.map((item) => {
              const id = item.entry_id
              const checked = selected(id)
              const locked = checked && prior.includes(id)
              const description = item.data?.description
              return (
                <div className="upgrade-option" key={id}>
                  <button
                    type="button"
                    aria-pressed={checked}
                    disabled={
                      confirmed ||
                      locked ||
                      (!checked && (!style || amount > 1) && picked.length >= amount)
                    }
                    onClick={() => {
                      const keep = rows.filter(
                        (row) =>
                          !(checked ? [item] : style && amount === 1 ? picked : []).some(
                            (other) => row._ref === other.entry_id
                          )
                      )
                      onChange?.(
                        field,
                        checked ? keep : [...keep, { _ref: id, _source: item.source }]
                      )
                    }}
                  >
                    {checked ? <LuCheck /> : <LuPlus />}
                    {item.name}
                  </button>
                  {description ? (
                    <UpgradeDetails
                      schema={schema}
                      types={types}
                      kind={feat ? 'feat' : 'rule'}
                      entries={[{ ...item.data, name: item.name }]}
                    >
                      {t('upgrade.details')}
                    </UpgradeDetails>
                  ) : null}
                </div>
              )
            })}
          </div>
        </>
      )}
      <GrantFollowups sources={picked.map((item) => item.entry_id)} />
      {children(picked.length === amount)}
    </>
  )
}
