import InteractionTitle from './InteractionTitle'
import ItemQuantity from './ItemQuantity'
import { useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  LuArrowRight,
  LuArrowLeft,
  LuChevronRight,
  LuPlus,
  LuGem,
  LuFlaskRound,
  LuCheck,
  LuChevronDown,
  LuGift,
  LuHandHeart,
  LuMessageCircle,
  LuFeather,
  LuMapPin,
  LuScrollText,
  LuDices,
  LuCalendarDays,
  LuGrid2X2,
  LuPersonStanding,
  LuPackage,
  LuRoute,
  LuShield,
  LuSkull,
  LuSwords,
  LuUsers,
  LuHeart,
  LuStore,
  LuUserRound,
  LuFootprints,
  LuUndo2,
  LuSearch,
  LuCircleCheck,
  LuBookOpen,
  LuSparkles,
} from 'react-icons/lu'
import type { Scene } from './stageModel'
import type { Schema } from '../../api'
import { cancelBtn, submitBtn, inputStyle } from './campaignEditorShared'
import CharacterDialog from '../characters/CharacterDialog'
import CharacterChoice from './CharacterChoice'
import { categories, type Kind, type Subject, type Change, type Save } from './fieldState'
import { useCrew, label } from './crew'
import SegmentControl from './SegmentControl'

const presets: Record<string, string[]> = {
  person: ['talk', 'friendly', 'hostile', 'gift', 'trade', 'battle', 'hurt', 'fled', 'dead'],
  monster: ['battle', 'hurt', 'fled', 'defeated', 'captured', 'dead', 'loot', 'talk', 'friendly'],
  item: ['take', 'gift'],
  clue: ['revealed', 'verified', 'share'],
  quest: ['accepted', 'declined', 'done', 'failed'],
  scene: ['visited', 'searched', 'closed', 'loot'],
  event: ['happened', 'skipped', 'changed'],
  check: ['passed', 'failed'],
  combat: ['won', 'retreated', 'escaped', 'defeat'],
  other: ['talk', 'gift', 'battle', 'trade', 'searched', 'changed'],
}
const icons: Record<string, typeof LuCheck> = {
  talk: LuMessageCircle,
  friendly: LuHandHeart,
  hostile: LuShield,
  gift: LuGift,
  take: LuPackage,
  trade: LuStore,
  battle: LuSwords,
  hurt: LuHeart,
  dead: LuSkull,
  fled: LuFootprints,
  captured: LuUserRound,
  defeated: LuShield,
  loot: LuPackage,
  transfer: LuArrowRight,
  consume: LuSparkles,
  lose: LuSearch,
  return: LuGift,
  custom: LuFeather,
  visited: LuRoute,
  share: LuUsers,
  verified: LuCircleCheck,
  accepted: LuBookOpen,
  searched: LuSearch,
}
const families: Record<string, typeof LuCheck> = {
  auto: LuSparkles,
  person: LuUserRound,
  monster: LuShield,
  scene: LuMapPin,
  quest: LuScrollText,
  event: LuCalendarDays,
  check: LuDices,
  clue: LuSearch,
  combat: LuSwords,
}
export type Request = {
  subject?: Subject
  trade?: boolean
  vendor?: Subject
  detail?: string
  undo?: { id: string; change: Change }
  bag?: boolean
  holder?: string
  lot?: string
  action?: string
  battle?: boolean
}
export default function FieldDialog({
  request,
  subjects,
  current,
  scene,
  place,
  save,
  close,
  open,
  disabled,
  revision,
}: {
  request: Request
  subjects: Subject[]
  current: Map<string, Change>
  place?: { id: string; name: string }
  scene?: Scene
  save: Save
  close: () => void
  open: (r: Request) => void
  disabled: boolean
  revision: number
}) {
  const { t } = useTranslation()
  const { members } = useCrew()
  const { undo } = request
  const [start, refresh] = useState(revision)
  const [scope, setScope] = useState(scene ? 'scene' : place ? 'place' : 'free')
  const [newId] = useState(() => crypto.randomUUID())
  const [key, choose] = useState(request.subject?.key ?? '')
  const [kind, category] = useState<Kind>(request.subject?.category ?? 'other')
  const [name, rename] = useState(request.subject?.name ?? '')
  const heading = useRef<HTMLButtonElement>(null)
  const [action, pick] = useState(request.action ?? '')
  const [style, show] = useState('auto')
  const [palette, expand] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const freeNote = useRef<HTMLTextAreaElement>(null)
  function enterAction(k: string) {
    expand(false)
    pick(k)
    select('')
    count('1')
    requestAnimationFrame(() =>
      (k === 'custom' ? freeNote.current : heading.current)?.focus({ preventScroll: true })
    )
  }
  const [custom, setCustom] = useState('')
  const [detail, write] = useState(request.detail?.slice(0, 2500) ?? '')
  const [pending, wait] = useState(false)
  const [error, fail] = useState(false)
  const [role, select] = useState('')
  const [other, companion] = useState('')
  const [product, provide] = useState(
    subjects.find(
      (s) => s.category === 'item' && !members.some((m) => m.items.some((i) => i.key === s.key))
    )?.key ?? ''
  )
  const [newItem, nameItem] = useState('')
  const [qty, count] = useState('1')
  const lock = useRef(false)
  const next = useRef<Request | undefined>(undefined)
  const subject = request.subject ?? subjects.find((x) => x.key === key)
  const previous = current.get(key)
  const stale = start !== revision
  const choices = subjects.filter((x) => x.category !== 'sale')
  const holderList = members.flatMap((m) =>
    m.items
      .filter((i) => i.key === key && (!request.lot || i.lot === request.lot))
      .map((i) => ({ m, i }))
  )
  const [fromId, from] = useState(request.holder ?? '')
  const held = holderList.find((r) => r.m.id === fromId) ?? holderList[0]
  const base = subject?.kind === '怪物' ? 'monster' : kind
  const group = style === 'auto' ? base : style
  const options = (
    group === 'item' && held
      ? ['transfer', 'consume', 'return', 'lose']
      : (presets[group] ?? presets.other)
  ).filter((k) => !(held && ['gift', 'loot'].includes(k)))
  const op = action
  const acquiring = ['take', 'gift', 'loot'].includes(op)
  const moving = acquiring || ['transfer', 'consume', 'return', 'lose'].includes(op)
  const needsRole = acquiring || op === 'transfer'
  const recipient =
    members.find((m) => m.id === role && (!moving || held?.m.id !== role)) ??
    (needsRole && members.filter((m) => m.id !== held?.m.id).length === 1
      ? members.find((m) => m.id !== held?.m.id)
      : undefined)
  const items = choices.filter(
    (s) => s.category === 'item' && !members.some((m) => m.items.some((i) => i.key === s.key))
  )
  const giving = acquiring && kind !== 'item'
  const item = giving ? items.find((i) => i.key === product) : subject
  const itemName = giving ? item?.name || newItem.trim() : name.trim()
  const persons = choices.filter((s) => s.category === 'person')
  const target = giving
    ? (subject ?? { name, key: key || newId })
    : persons.find((p) => p.key === other)
  const amount = Number(qty)
  const caption = (k: string) => t('desk.state.' + k)
  const actorName = recipient ? label(recipient, members) : ''
  const end = op === 'custom' ? custom.trim() : op ? caption(op) : ''
  const result = moving
    ? [
        acquiring ? target?.name : held?.m.name,
        end,
        needsRole ? actorName : op === 'return' ? target?.name : null,
        '× ' + amount,
      ]
        .filter(Boolean)
        .join(' · ')
    : [end, actorName].filter(Boolean).join(' · ')
  const valid =
    !!undo ||
    !!(
      name.trim() &&
      end &&
      (!moving ||
        (itemName &&
          (!needsRole || recipient) &&
          Number.isInteger(amount) &&
          amount > 0 &&
          amount <= (held?.i.quantity ?? 999999) &&
          (op !== 'transfer' || recipient?.id !== held?.m.id) &&
          (op !== 'return' || target)))
    )
  function reset() {
    expand(false)
    show('auto')
    pick('')
    select('')
    companion('')
    provide(items[0]?.key ?? '')
    nameItem('')
    count('1')
    setCustom('')
  }
  function decision(id: string, added?: boolean) {
    select(id)
    if (added) refresh(revision + 1)
  }
  async function submit(dismiss: () => void) {
    if (pending || disabled || lock.current || stale || !valid) return
    lock.current = true
    wait(true)
    fail(false)
    const move: Schema<'ItemMove'> | undefined = moving
      ? {
          lot: held?.i.lot ?? crypto.randomUUID(),
          operation: (op === 'loot' ? 'take' : op) as Schema<'ItemMove'>['operation'],
          quantity: amount,
          sender: held?.m.id,
          recipient: needsRole ? recipient?.id : undefined,
          other: target?.name,
          origin: target?.key,
        }
      : undefined
    try {
      const ok = await save({
        version: 1,
        category: undo ? 'undo' : moving ? 'item' : kind,
        key: undo?.change.key ?? ((giving ? item?.key : key) || newId),
        name: undo?.change.name ?? (moving ? itemName : name.trim()),
        scene_key:
          (scope === 'scene' ? scene?.key : scope === 'place' ? place?.id : null) ?? 'free',
        scene_name:
          (scope === 'scene' ? scene?.entry.name : scope === 'place' ? place?.name : '')?.slice(
            0,
            400
          ) || t('desk.noPlace'),
        result: undo ? t('desk.undone') : result,
        detail: detail.trim(),
        ...(undo
          ? { undo: undo.id }
          : move
            ? { move }
            : recipient
              ? { participant: recipient.id }
              : {}),
      })
      if (ok) dismiss()
      else fail(true)
    } finally {
      wait(false)
      lock.current = false
    }
  }
  const Icon =
    kind === 'item'
      ? LuPackage
      : base === 'monster'
        ? LuSwords
        : kind === 'person'
          ? LuUserRound
          : LuPersonStanding
  const cover = scene?.module?.assets?.filter((a) => a.kind === 'gallery' && a.id)
  const source = scene?.module?.entries.find(
    (e) => JSON.stringify([scene.module?.id, e.id]) === key
  )
  const photo = source && cover?.find((a) => a.entryId === source.id)
  const status = ['hurt', 'fled', 'dead', 'captured', 'defeated']
  const attitude = ['friendly', 'hostile']
  const main = options.filter((k) => !status.includes(k) && !attitude.includes(k))
  const pageTitle = t(
    undo
      ? 'desk.undo'
      : kind === 'item'
        ? 'desk.itemAction'
        : base === 'monster'
          ? 'desk.monsterAction'
          : kind === 'person'
            ? 'desk.personAction'
            : 'desk.change'
  )
  const NavIcon = icons[op] ?? Icon
  function focusAction(k: string) {
    requestAnimationFrame(() => {
      const el = heading.current?.closest('[role=dialog]')
      const target =
        el?.querySelector<HTMLButtonElement>('[data-choice="' + k + '"]') ?? heading.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'nearest' })
    })
  }
  function back() {
    pick('')
    fail(false)
    focusAction(op)
  }
  const title = op ? caption(op) : pageTitle
  const hasSubject = !!name.trim() && (!!request.subject || (!!op && !!key))
  return createPortal(
    <CharacterDialog
      title={
        undo ? (
          pageTitle
        ) : (
          <InteractionTitle
            icon={<NavIcon />}
            title={title}
            photo={photo}
            name={hasSubject ? name : undefined}
          />
        )
      }
      maxWidth={520}
      onClose={pending ? undefined : () => (next.current ? open(next.current) : close())}
    >
      {(dismiss) => (
        <form
          className="hosting-fields desk-form event-form"
          onSubmit={(e) => {
            e.preventDefault()
            void submit(dismiss)
          }}
        >
          {(request.detail?.length ?? 0) > 2500 && <div role="alert">{t('desk.shortResult')}</div>}
          <fieldset disabled={pending}>
            {undo ? (
              <>
                <strong>
                  {undo.change.name} · {undo.change.result}
                </strong>
                <p>{t(undo.change.move ? 'desk.undoBag' : 'desk.keepHistory')}</p>
              </>
            ) : (
              <>
                {op && (scene || place) && (
                  <label>
                    {t('desk.recordAt')}
                    <select
                      style={inputStyle}
                      value={scope}
                      onChange={(e) => setScope(e.target.value)}
                    >
                      {scene && <option value="scene">{scene.entry.name}</option>}
                      {place && (
                        <option value="place">
                          {t('prepare.party')} · {place.name}
                        </option>
                      )}
                      <option value="free">{t('desk.noPlace')}</option>
                    </select>
                  </label>
                )}
                {moving && [held?.m, recipient].some((m) => m && m.schema_ref !== 'guest') && (
                  <strong role="status">{t('desk.sheetMove')}</strong>
                )}
                {!op && previous && (
                  <div className="event-prior">
                    {t('desk.sourceStatus')} · {previous.result}
                  </div>
                )}
                {!request.subject && (!op || !key) && (
                  <>
                    {choices.length > 0 && (
                      <label>
                        {t('desk.target')}
                        <select
                          style={inputStyle}
                          value={key}
                          onChange={(e) => {
                            const s = choices.find((x) => x.key === e.target.value)
                            choose(s?.key ?? '')
                            rename(s?.name ?? '')
                            category(s?.category ?? 'other')
                            reset()
                          }}
                        >
                          <option value="">{t('desk.improv')}</option>
                          {choices.map((s) => (
                            <option value={s.key} key={s.key}>
                              {s.name} · {s.kind ?? t('desk.kind.' + s.category)}
                              {choices.some((x) => s.name === x.name && x.key !== s.key)
                                ? ' #' + s.key.slice(-8)
                                : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {!key && (
                      <div className="desk-pair">
                        <label>
                          {t('desk.category')}
                          <select
                            style={inputStyle}
                            value={kind}
                            onChange={(e) => {
                              category(e.target.value as Kind)
                              reset()
                            }}
                          >
                            {categories
                              .filter((k) => k !== 'sale')
                              .map((k) => (
                                <option key={k} value={k}>
                                  {t('desk.kind.' + k)}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label>
                          {t('desk.name')}
                          <input
                            value={name}
                            style={inputStyle}
                            required
                            maxLength={100}
                            onChange={(e) => rename(e.target.value)}
                          />
                        </label>
                      </div>
                    )}
                  </>
                )}
                {!op && (
                  <div className="event-menu fade-in">
                    {[
                      [...main],
                      options.filter((k) => attitude.includes(k)),
                      options.filter((k) => status.includes(k)),
                    ].map(
                      (section, i) =>
                        section.length > 0 && (
                          <div
                            key={i}
                            className={['event-actions', 'event-strip', 'event-strip'][i]}
                          >
                            {i === 1 && <span>{t('desk.side')}</span>}
                            {i === 2 && <span>{t('desk.situation')}</span>}
                            {section.map((k) => {
                              const Glyph = icons[k] ?? LuCheck
                              return (
                                <button
                                  data-choice={k}
                                  ref={k === (main[0] ?? 'custom') ? heading : undefined}
                                  type="button"
                                  key={k}
                                  disabled={(k === 'trade' || k === 'battle') && !name.trim()}
                                  onClick={() => {
                                    if (k === 'trade' || k === 'battle') {
                                      next.current =
                                        k === 'trade'
                                          ? {
                                              trade: true,
                                              vendor: subject ?? {
                                                category: 'person',
                                                key: 'local:' + newId,
                                                name,
                                              },
                                            }
                                          : {
                                              battle: true,
                                              subject: subject ?? {
                                                category: 'person',
                                                key: newId,
                                                name,
                                              },
                                            }
                                      dismiss()
                                      return
                                    }
                                    enterAction(k)
                                  }}
                                >
                                  <Glyph />
                                  {caption(k)}
                                  {i === 0 && <LuChevronRight />}
                                </button>
                              )
                            })}
                          </div>
                        )
                    )}
                    <div className="event-write">
                      <button
                        type="button"
                        data-choice="custom"
                        onClick={() => enterAction('custom')}
                      >
                        <LuFeather />
                        {caption('custom')}
                      </button>
                      <button
                        type="button"
                        aria-expanded={palette}
                        ref={toggle}
                        onClick={() => expand((v) => !v)}
                      >
                        <LuGrid2X2 />
                        {style === 'auto' ? t('desk.otherActions') : t('desk.families.' + style)}
                        <LuChevronDown />
                      </button>
                    </div>
                    <div
                      className="event-palette"
                      data-open={palette}
                      inert={!palette}
                      aria-hidden={!palette}
                      onKeyDownCapture={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation()
                          expand(false)
                          toggle.current?.focus()
                        }
                      }}
                    >
                      <div>
                        <SegmentControl
                          grid
                          label={t('desk.otherActions')}
                          value={style}
                          options={Object.entries(families).map(([k, Glyph]) => ({
                            key: k,
                            label: (
                              <>
                                {style === k ? <LuCheck /> : <Glyph />}
                                {t('desk.families.' + k)}
                              </>
                            ),
                          }))}
                          onChange={(k) => {
                            reset()
                            show(k)
                            requestAnimationFrame(() => heading.current?.focus())
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}
                {op && (
                  <div className="event-task fade-in" key={op}>
                    <button type="button" ref={heading} className="event-back" onClick={back}>
                      <LuArrowLeft />
                      {t('desk.switchAction')}
                    </button>
                    {op === 'custom' && (
                      <label className="fade-in">
                        {t('desk.freeText')}
                        <textarea
                          ref={freeNote}
                          rows={3}
                          style={inputStyle}
                          required
                          value={custom}
                          maxLength={200}
                          onChange={(e) => setCustom(e.target.value)}
                        />
                      </label>
                    )}
                    {moving ? (
                      <div className="event-target fade-in" key={op}>
                        {held && (
                          <div className="crew-top">
                            <LuPackage />
                            {held.m.name} · {t('desk.left', { n: held.i.quantity })}
                          </div>
                        )}
                        {holderList.length > 1 && !request.holder && (
                          <label>
                            {t('desk.holder')}
                            <select
                              style={inputStyle}
                              value={held?.m.id}
                              onChange={(e) => {
                                from(e.target.value)
                                select('')
                              }}
                            >
                              {holderList.map((r) => (
                                <option key={r.m.id} value={r.m.id}>
                                  {r.m.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {giving && (
                          <div className="event-goods">
                            <div className="event-caption">{t('desk.pickLoot')}</div>
                            {items.length <= 6 ? (
                              <div
                                role="group"
                                aria-label={t('desk.pickLoot')}
                                className="event-products"
                              >
                                {items.map((x) => {
                                  const Glyph = /符|戒|珠|宝石|amulet|ring|gem/i.test(x.name)
                                    ? LuGem
                                    : /瓶|药|potion|flask/i.test(x.name)
                                      ? LuFlaskRound
                                      : LuPackage
                                  return (
                                    <button
                                      type="button"
                                      key={x.key}
                                      aria-pressed={x.key === product}
                                      onClick={() => provide(x.key)}
                                    >
                                      <Glyph />
                                      {x.name}
                                      {x.key === product && <LuCheck />}
                                    </button>
                                  )
                                })}
                                {items.length > 0 && (
                                  <button
                                    type="button"
                                    aria-pressed={!product}
                                    onClick={() => provide('')}
                                  >
                                    <LuPlus />
                                    {t('desk.newLoot')}
                                  </button>
                                )}
                              </div>
                            ) : (
                              <select
                                style={inputStyle}
                                aria-label={t('desk.pickLoot')}
                                value={product}
                                onChange={(e) => provide(e.target.value)}
                              >
                                {items.map((x) => (
                                  <option key={x.key} value={x.key}>
                                    {x.name}
                                  </option>
                                ))}
                                <option value="">{t('desk.newLoot')}</option>
                              </select>
                            )}
                            {!product && (
                              <input
                                required
                                style={inputStyle}
                                aria-label={t('desk.newLoot')}
                                placeholder={t('desk.newLoot')}
                                maxLength={100}
                                value={newItem}
                                onChange={(e) => nameItem(e.target.value)}
                              />
                            )}
                          </div>
                        )}
                        {!giving && (op === 'gift' || op === 'return') && (
                          <label>
                            {t(op === 'gift' ? 'desk.from' : 'desk.givenTo')}
                            <select
                              style={inputStyle}
                              value={other}
                              onChange={(e) => companion(e.target.value)}
                            >
                              <option value="">{t('desk.pickNpc')}</option>
                              {persons.map((x) => (
                                <option key={x.key} value={x.key}>
                                  {x.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {needsRole && (
                          <CharacterChoice
                            title={t('desk.receives')}
                            value={recipient?.id ?? ''}
                            exclude={held?.m.id}
                            onChange={decision}
                          />
                        )}
                        {(held?.i.quantity ?? 2) > 1 && (
                          <ItemQuantity value={qty} onChange={count} max={held?.i.quantity} />
                        )}
                        {held && amount > held.i.quantity && (
                          <div role="alert">{t('desk.over')}</div>
                        )}
                        {(!amount || amount < 1) && <div role="alert">{t('desk.minQty')}</div>}
                      </div>
                    ) : (
                      op && (
                        <CharacterChoice
                          title={t('desk.involved')}
                          value={role}
                          optional
                          onChange={decision}
                        />
                      )
                    )}
                    {(op !== 'custom' || !!detail) && (
                      <details className="event-extra" open={!!request.detail}>
                        <summary>
                          {t('desk.detail')}
                          <LuChevronDown />
                        </summary>
                        <textarea
                          style={inputStyle}
                          aria-label={t('desk.detail')}
                          rows={2}
                          maxLength={2500}
                          value={detail}
                          onChange={(e) => write(e.target.value)}
                        />
                      </details>
                    )}
                  </div>
                )}
              </>
            )}
            {(error || stale) && (
              <div role="alert">{t(stale ? 'desk.stale' : 'desk.writeError')}</div>
            )}
            {(op || undo) && (
              <div className="desk-row desk-submit">
                {valid && moving && (
                  <span className="event-consequence">
                    <LuPackage />
                    <strong>
                      {itemName} × {amount}
                    </strong>
                    {recipient && <> → {actorName}</>}
                  </span>
                )}
                {!moving && (
                  <button type="button" className="event-quiet" style={cancelBtn} onClick={dismiss}>
                    {t('common.cancel')}
                  </button>
                )}
                <button
                  type="submit"
                  style={submitBtn}
                  disabled={pending || disabled || !valid || stale}
                >
                  {undo ? <LuUndo2 /> : <LuCheck />}
                  {op === 'gift'
                    ? t('desk.offer')
                    : t(undo ? 'desk.undo' : moving ? 'desk.confirmMove' : 'desk.record')}
                </button>
              </div>
            )}
          </fieldset>
        </form>
      )}
    </CharacterDialog>,
    document.body
  )
}
