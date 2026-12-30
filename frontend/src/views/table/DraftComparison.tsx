import { useTranslation } from 'react-i18next'
import CharacterDialog from '../../components/characters/CharacterDialog'
import { original, sameTarget, type Change, type Snapshot } from './tableDraft'
import type { Module, Session } from './store'

interface Props {
  base: Snapshot
  local: Snapshot
  server: Snapshot
  changes: Change[]
  onClose: () => void
}

export default function DraftComparison({ base, local, server, changes, onClose }: Props) {
  const { t } = useTranslation()
  const targets = changes.flatMap((c) => [
    c,
    ...(c.chapters ?? []).map((m) => ({ kind: 'modules' as const, id: m.id, value: m })),
  ])
  const labels = [t('tableRecovery.base'), t('tableRecovery.draft'), t('tableRecovery.server')]
  return (
    <CharacterDialog title={t('tableRecovery.compare')} onClose={onClose}>
      {targets
        .filter((c, i, list) => list.findIndex((x) => sameTarget(c, x)) === i)
        .map((c) => {
          const versions = [base, local, server].map((s) => original(s, c).value)
          const entries = versions.map(
            (v) =>
              new Map(
                (c.kind === 'modules' ? ((v as Module | null)?.entries ?? []) : []).map((e) => [
                  e.id,
                  e,
                ])
              )
          )
          const changed = [...new Set(entries.flatMap((m) => [...m.keys()]))].filter((id) =>
            entries.some(
              (m) =>
                m.get(id)?.name !== entries[0].get(id)?.name ||
                m.get(id)?.text !== entries[0].get(id)?.text
            )
          )
          return (
            <section key={c.kind + c.id} style={{ overflowWrap: 'anywhere' }}>
              <h3>
                {c.kind === 'settings'
                  ? t('tableRecovery.settings')
                  : ((versions[1] as Module | Session | null)?.title ?? c.id)}
              </h3>
              {versions.map((v, i) => (
                <div key={labels[i]} style={{ marginBlock: 14 }}>
                  <strong>
                    {labels[i]} ·{' '}
                    {t('tableRecovery.version', {
                      revision: i === 2 ? server.revision : base.revision,
                    })}
                  </strong>
                  {c.kind !== 'settings' && (
                    <div>{(v as Module | Session | null)?.title ?? t('tableRecovery.missing')}</div>
                  )}
                  {changed.map((id) => {
                    const entry = entries[i].get(id)
                    if (!entry)
                      return (
                        <div key={id}>
                          {t('tableRecovery.missingEntry')} ·{' '}
                          {entries.find((m) => m.has(id))?.get(id)?.name}
                        </div>
                      )
                    return (
                      <div
                        key={id}
                        style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, marginBlock: 6 }}
                      >
                        <span style={{ color: 'var(--gold)' }}>{entry.name}</span>
                        <br />
                        {entry.text}
                      </div>
                    )
                  })}
                  <details>
                    <summary style={{ color: 'var(--text-dim)', cursor: 'pointer' }}>
                      {t('tableRecovery.details')}
                    </summary>
                    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      {JSON.stringify(v, null, 2)}
                    </pre>
                  </details>
                </div>
              ))}
            </section>
          )
        })}
    </CharacterDialog>
  )
}
