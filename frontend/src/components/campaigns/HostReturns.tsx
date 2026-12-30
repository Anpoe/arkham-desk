import { LuArrowUpRight } from 'react-icons/lu'
import { StageMenuItem } from './StageMenuItem'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useUISettings } from '../../context/UISettingsContext'
import { useEffect } from 'react'
import { read, reader, type Item } from './HostSources'
export function Returns({ cid, version, menu }: { cid: string; version: number; menu?: boolean }) {
  const { t } = useTranslation()
  const [list, set] = useState<Item[]>([])
  const { hide_library } = useUISettings()
  useEffect(() => {
    let live = true
    read(cid)
      .then((rows) => {
        if (live) set(rows)
      })
      .catch(() => {
        if (live) set([])
      })
    return () => {
      live = false
    }
  }, [cid, version])
  return (
    <>
      {list.map((r) =>
        r.kind === 'book' && hide_library ? null : (
          <StageMenuItem key={r.kind + r.source_id} inline={!menu}>
            <Link
              style={{ overflowWrap: 'anywhere' }}
              to={
                r.kind === 'book'
                  ? reader(r.source_id, r.page)
                  : '/prep?module=' + encodeURIComponent(r.source_id)
              }
            >
              {menu && <LuArrowUpRight size={16} />}
              {r.kind === 'book'
                ? t('prepare.returnPage', { page: r.page })
                : t(r.revised ? 'prepare.returnRevised' : 'prepare.returnModule')}{' '}
              · {r.title}
            </Link>
          </StageMenuItem>
        )
      )}
    </>
  )
}
