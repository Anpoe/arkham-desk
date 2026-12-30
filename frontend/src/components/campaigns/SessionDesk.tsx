import { createPortal } from 'react-dom'
import CharacterDialog from '../characters/CharacterDialog'
import GmScreenView from '../../views/GmScreenView'
import { names } from './PreparationNames'
import { Crew, PartyActionContext, type Member } from './crew'
import PartyBag from './PartyBag'
import './interactions.css'
import { useState, useRef, useContext, useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  LuSwords,
  LuBackpack,
  LuStore,
  LuNotebookPen,
  LuUndo2,
  LuChevronRight,
  LuHistory,
} from 'react-icons/lu'
import { cancelBtn } from './campaignEditorShared'
import StageReading from './StageReading'
import type { Entry } from '../../views/table/store'
import type { Host, Scene, SceneDetail } from './stageModel'
import { readChanges, subject, remaining, type Save, type Subject } from './fieldState'
import TradeShelf from './TradeShelf'
import FieldDialog, { type Request } from './FieldDialog'

export default function SessionDesk({
  data,
  onPerson,
  scene,
  detail,
  rows,
  choose,
  live,
  save,
  disabled,
}: {
  onPerson?: (entry: Entry) => void
  data: Host
  scene?: Scene
  detail?: SceneDetail
  rows: Scene[]
  choose: (s: Scene) => void
  live: boolean
  save?: Save
  disabled: boolean
}) {
  const { t } = useTranslation()
  const [request, setRequest] = useState<Request>()
  const members = data.party ?? []
  const setPartyAction = useContext(PartyActionContext)
  useLayoutEffect(() => {
    if (!setPartyAction) return
    setPartyAction({
      members: data.party ?? [],
      open: live ? undefined : () => setRequest({ bag: true }),
    })
    return () => setPartyAction(null)
  }, [live, data.party, setPartyAction])
  async function register(m: Member) {
    if (!save || disabled) return false
    return save({
      version: 1,
      key: m.id,
      category: 'person',
      name: m.name,
      result: t(members.some((x) => x.id === m.id) ? 'desk.roleEdit' : 'desk.joined'),
      detail: m.memo ?? '',
      scene_key: scene?.key ?? 'free',
      scene_name: scene?.entry.name.slice(0, 400) || t('stage.manual'),
      guest: { hp: m.hp, ac: m.ac },
    })
  }
  const [target, setTarget] = useState<Subject>()
  function open(req?: Request) {
    if (req?.battle) {
      setTarget(req.subject && { ...req.subject })
      setRequest(undefined)
      toggle(true)
    } else setRequest(req)
  }
  const [fighting, toggle] = useState(false)
  const follow = useRef<Request | undefined>(undefined)
  const { current, latest, valid } = readChanges(data.records)
  const histories = new Map<string, typeof valid>()
  for (const r of valid) {
    const items = histories.get(r.change.key) ?? []
    items.push(r)
    histories.set(r.change.key, items)
  }
  const options = new Map<string, Subject>()
  const roster: (Subject & { entry: Entry })[] = []
  if (scene && detail) {
    const { bundle } = detail
    const entries = [
      scene.entry,
      ...detail.cast.flatMap(({ person }) => {
        if (!person) return []
        const source = person.source
        const ref =
          source && source.module_id === scene.module?.id
            ? scene.module?.entries.find((e) => e.id === source.entry_id)
            : undefined
        return [
          {
            ...ref,
            id: ref?.id ?? person.id,
            kind: '人物',
            name: person.label,
            text: ref?.text ?? '',
          },
        ]
      }),
      ...bundle.entityGroups.flatMap((g) => g.items.map((i) => i.entry)),
      ...bundle.locations,
      ...bundle.eventLanes.flatMap((l) => l.events.map((ev) => ev.entry)),
    ]
    for (const e of entries) {
      const s = subject(scene, e)
      if (s.category === 'person' && !options.has(s.key)) roster.push({ ...s, entry: e })
      options.set(s.key, s)
    }
  }
  for (const change of current.values()) {
    if (!change.guest && change.category !== 'undo' && !options.has(change.key))
      options.set(change.key, { key: change.key, name: change.name, category: change.category })
  }
  const preferred = fighting ? target : undefined
  if (preferred && !roster.some((r) => r.key === preferred.key)) {
    roster.push({
      ...preferred,
      entry: { id: preferred.key, kind: preferred.kind ?? '怪物', name: preferred.name, text: '' },
    })
  }
  const canAct = live && !!save
  return (
    <Crew.Provider value={{ members, register }}>
      {canAct && (
        <div className="desk-actions">
          <div className="desk-row">
            <button type="button" style={cancelBtn} disabled={disabled} onClick={() => open({})}>
              <LuNotebookPen />
              {t('desk.change')}
            </button>
            <button
              type="button"
              style={cancelBtn}
              aria-expanded={fighting}
              aria-haspopup="dialog"
              onClick={() => open({ battle: true })}
            >
              <LuSwords />
              {t('desk.battle')}
            </button>
            <button
              type="button"
              style={cancelBtn}
              disabled={disabled}
              onClick={() => open({ trade: true })}
            >
              <LuStore />
              {t('desk.trade')}
            </button>
            <button type="button" style={cancelBtn} onClick={() => open({ bag: true })}>
              <LuBackpack />
              {t('desk.bag')} · {members.length}
            </button>
          </div>
          {fighting &&
            createPortal(
              <CharacterDialog
                maxWidth={1160}
                title={
                  <span className="enc-title">
                    <LuSwords />
                    {t('desk.gm')}
                    <small>{scene?.entry.name}</small>
                  </span>
                }
                onClose={() => {
                  toggle(false)
                  setRequest(follow.current)
                  follow.current = undefined
                }}
              >
                {(dismiss) => (
                  <GmScreenView
                    encounter={{
                      cid: data.campaign_id,
                      disabled,
                      preferred,
                      guests: members.filter((m) => m.schema_ref === 'guest'),
                      roster,
                      module: scene?.module,
                      onResult: (subject, detail) => {
                        follow.current = { subject, detail }
                        dismiss()
                      },
                    }}
                  />
                )}
              </CharacterDialog>,
              document.body
            )}
        </div>
      )}
      {current.size > 0 && (
        <details className="stage-fold desk-current">
          <summary>
            <LuHistory size={17} />
            <b>
              {t('desk.current')} · {current.size}
            </b>
            <LuChevronRight size={16} />
          </summary>
          {Array.from(current.values())
            .reverse()
            .map((c) => (
              <div className="desk-row" key={c.key}>
                <span>
                  {c.name} ·{' '}
                  {c.sale
                    ? c.sale.seller + ' · ' + t('desk.left', { n: remaining(c.sale) })
                    : c.result}
                </span>
                {c.category === 'person' && (histories.get(c.key)?.length ?? 0) > 1 && (
                  <details className="stage-fold">
                    <summary>{t('desk.rawLog')}</summary>
                    {histories.get(c.key)?.map((r) => (
                      <p key={r.id}>
                        {r.change.scene_name} · {r.change.result}
                      </p>
                    ))}
                  </details>
                )}
                {canAct && (
                  <button
                    className="stage-link"
                    disabled={disabled}
                    onClick={() =>
                      open(
                        c.guest ? { bag: true } : { subject: options.get(c.key), trade: !!c.sale }
                      )
                    }
                  >
                    {t(c.sale ? 'desk.trade' : 'desk.update')}
                  </button>
                )}
              </div>
            ))}
          {canAct && latest && (
            <button
              className="stage-link"
              disabled={disabled}
              onClick={() => open({ undo: latest })}
            >
              <LuUndo2 size={16} />
              {t('desk.undo')} · {latest.change.name}
            </button>
          )}
        </details>
      )}
      {scene && detail && (
        <StageReading
          key={JSON.stringify([scene.key, live ? data.sessions.at(-1)?.id : null])}
          scene={scene}
          live={live}
          detail={detail}
          rows={rows}
          choose={choose}
          current={current}
          onPerson={onPerson}
          past={valid.map((r) => r.change)}
          act={canAct && !disabled ? open : undefined}
        />
      )}
      {request?.trade && save && live && (
        <TradeShelf
          key={scene?.key ?? 'free'}
          request={request}
          scene={scene}
          current={current}
          people={roster.filter((s) => s.entry.kind === '人物')}
          save={save}
          close={() => open(undefined)}
          revision={data.revision}
          disabled={disabled}
        />
      )}
      {request?.bag && (
        <PartyBag
          close={() => open(undefined)}
          open={open}
          records={data.records}
          canAct={canAct}
        />
      )}
      {request && !request.bag && !request.trade && save && live && (
        <FieldDialog
          request={request}
          place={data.place ? { id: data.place, name: names(data.objects)(data.place) } : undefined}
          subjects={[...options.values()]}
          open={open}
          current={current}
          scene={scene}
          save={save}
          close={() => open(undefined)}
          disabled={disabled}
          revision={data.revision}
        />
      )}
    </Crew.Provider>
  )
}
