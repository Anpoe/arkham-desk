import type { Schema } from '../../api'
import { useTranslation } from 'react-i18next'
import { LuTrash2 } from 'react-icons/lu'
import { iconBtn } from './characterStyles'

type Pack = Schema<'PackSummary'>

export function groupPacks(packs: Pack[]) {
  const groups = new Map<string, Pack[]>()
  for (const pack of packs) {
    const match = /^5etools-cn-(2014|2024)-(.+)$/.exec(pack.pack_id)
    const edition = match?.[1]
    const suffix = ' · D&D ' + edition + ' 简体中文'
    const sameLibrary = pack.source_url === 'https://github.com/tjliqy/5etools-cn'
    const key =
      match && pack.schema_id === 'dnd-5e-' + edition && pack.name.endsWith(suffix)
        ? JSON.stringify([
            match[2],
            pack.name.slice(0, -suffix.length),
            pack.source_url,
            sameLibrary ? null : pack.version,
            sameLibrary ? pack.attribution?.split('\n')[0] : pack.attribution,
            pack.license,
            pack.license_url,
            sameLibrary
              ? null
              : pack.description?.replace('供 D&D ' + edition + ' 角色卡选用。', ''),
          ])
        : pack.pack_id
    const group = groups.get(key)
    if (group) group.push(pack)
    else groups.set(key, [pack])
  }
  return Array.from(groups.values())
}

export function EditionRow({ packs, remove }: { packs: Pack[]; remove?: (pack: Pack) => void }) {
  const { t } = useTranslation()
  const first = packs[0]
  return (
    <div
      style={{
        display: 'flex',
        gap: '6px 16px',
        alignItems: 'center',
        flexWrap: 'wrap',
        flex: 1,
        minWidth: 0,
      }}
    >
      <strong
        style={{ overflowWrap: 'anywhere', flex: '1 1 210px' }}
        title={first.description?.replace(/^供 D&D \d+ 角色卡选用。/, '')}
      >
        {first.name.replace(/ · D&D \d+ 简体中文$/, '')}
      </strong>
      {packs.map((pack) => (
        <span
          key={pack.pack_id}
          title={pack.description}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12,
            color: 'var(--text-muted)',
          }}
        >
          <b style={{ color: 'var(--gold)' }}>D&amp;D {pack.schema_id.slice(-4)}</b>
          {t('contentPacks.entries', { count: pack.entry_count })}
          {remove && (
            <button
              type="button"
              style={iconBtn}
              aria-label={t('contentPacks.uninstall', { name: pack.name })}
              title={t('contentPacks.uninstall', { name: pack.name })}
              onClick={() => remove(pack)}
            >
              <LuTrash2 size={14} aria-hidden="true" />
            </button>
          )}
        </span>
      ))}
    </div>
  )
}
