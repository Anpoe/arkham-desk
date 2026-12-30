import InteractionTitle from './InteractionTitle'
import ItemQuantity from './ItemQuantity'
import { useCrew } from './crew'
import CharacterChoice from './CharacterChoice'
import type { ContentTypeDefinition } from '../characters/ContentEntryDetail'
import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  LuStore,
  LuPackage,
  LuPlus,
  LuPencil,
  LuArrowLeft,
  LuCheck,
  LuChevronDown,
  LuChevronRight,
  LuArrowRight,
  LuShoppingBag,
  LuCoins,
  LuBookOpen,
  LuUserRound,
  LuSparkles,
} from 'react-icons/lu'
import CharacterDialog from '../characters/CharacterDialog'
import ContentBrowser from '../characters/ContentBrowser'
import { content } from '../../api'
import { cancelBtn, submitBtn, inputStyle } from './campaignEditorShared'
import type { Scene } from './stageModel'
import type { Entry } from '../../views/table/store'
import type { Request } from './FieldDialog'
import type { Subject, Change, Save } from './fieldState'
import {
  getMerchants,
  startMerchant,
  goodsFor,
  shelfFor,
  starterIds,
  catalogOffer,
  type Offer,
  type Vendor,
} from './market'
import './market.css'

export default function TradeShelf({
  people,
  current,
  request,
  scene,
  close,
  save,
  disabled,
  revision,
}: {
  people: (Subject & { entry: Entry })[]
  current: Map<string, Change>
  request: Request
  scene?: Scene
  close: () => void
  save: Save
  disabled: boolean
  revision: number
}) {
  const { t } = useTranslation()
  const coin = t('desk.coin')
  const sellers = getMerchants(people, current, scene)
  const prior = request.subject && current.get(request.subject.key)
  const initial = prior?.sale
    ? { name: prior.sale.seller, key: prior.sale.vendor ?? 'legacy:' + prior.key }
    : (request.vendor ?? startMerchant(sellers))
  const [vendor, pick] = useState<Vendor | undefined>(initial)
  const [newSeller, rename] = useState('')
  const [defaults, seed] = useState<Offer[]>([])
  const [loading, load] = useState(true)
  const [failed, catalogError] = useState(false)
  const { members } = useCrew()
  const [defs, definitions] = useState<ContentTypeDefinition[]>([])
  const [basket, select] = useState<Offer>()
  const [editing, edit] = useState(false)
  const [recipient, who] = useState(members.length === 1 ? members[0].id : '')
  const [payer, pays] = useState('')
  const receiver = members.find((m) => m.id === recipient)
  const buyer = members.find((m) => m.id === payer) ?? receiver
  const [quantity, count] = useState('1')
  const [cost, setCost] = useState('')
  const [stock, units] = useState('')
  const [start, refresh] = useState(revision)
  const [pending, wait] = useState(false)
  const [feedback, notice] = useState('')
  const [error, fail] = useState(false)
  const [catalog, view] = useState<string>()
  const [schema, version] = useState('dnd-5e-2014')
  const [manage, manageShelf] = useState(false)
  const lock = useRef(false)
  const focus = useRef<HTMLButtonElement>(null)
  const source = people.find((v) => v.key === vendor?.key)?.entry
  const module = scene?.module
  const attached = source ? goodsFor(source, module?.entries ?? []) : []
  const prepared = attached.map((e) => ({
    id: 'module:' + e.id,
    name: e.name,
    stock: 1,
    price: null,
    currency: coin,
  }))
  const ordinary =
    !prepared.length && module?.system !== 'coc' && !vendor?.key.startsWith('legacy:')
  const offers = vendor ? shelfFor(vendor, ordinary ? defaults : prepared, current) : []
  const visible = offers.filter((o) => o.stock > 0 || manage)
  const soldOut = offers.length - offers.filter((o) => o.stock > 0).length
  const stale = !!basket && revision !== start && !pending
  const price = Number(cost)
  const amount = Number(quantity)
  const goodAmount = Number.isSafeInteger(amount) && amount >= 1 && amount <= (basket?.stock ?? 0)
  const canWrite =
    !!basket &&
    basket.name.trim() &&
    basket.currency.trim() &&
    (editing
      ? /^\d+(\.\d{1,2})?$/.test(cost) &&
        price <= 999999.99 &&
        /^\d+$/.test(stock) &&
        Number(stock) <= 999999
      : !!buyer && !!receiver && goodAmount && basket.price != null)
  const money = (cents: number, currency: string) =>
    (cents / 100).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' ' + currency
  useEffect(() => {
    if (!catalog) return
    let live = true
    content
      .types(schema)
      .then((res) => {
        if (live) definitions(res.content_types as ContentTypeDefinition[])
      })
      .catch(() => {
        if (live) definitions([])
      })
    return () => {
      live = false
    }
  }, [catalog, schema])
  useEffect(() => {
    let active = true
    content
      .resolve('dnd-5e-2014', starterIds)
      .then((res) => {
        if (!active) return
        const items = starterIds.flatMap((id) => {
          const r = res.entries?.[id]
          if (!r || !r.name || r.missing || r.content_type !== 'item') return []
          return [catalogOffer(id, r.name, r.data?.cost, coin)]
        })
        seed(items)
        catalogError(!items.length)
      })
      .catch(() => {
        if (active) catalogError(true)
      })
      .finally(() => {
        if (active) load(false)
      })
    return () => {
      active = false
    }
  }, [coin])
  useEffect(() => {
    focus.current?.focus({ preventScroll: true })
  }, [vendor?.key, basket?.id, manage, catalog])
  function open(item: Offer, change: boolean) {
    edit(change)
    pays('')
    who(members.length === 1 ? members[0].id : '')
    select(item)
    refresh(revision)
    fail(false)
    notice('')
    units(String(item.stock))
    setCost(item.price == null ? '' : String(item.price / 100))
    count('1')
  }
  function changeSeller(v?: Vendor) {
    pick(v)
    select(undefined)
    notice('')
    fail(false)
    manageShelf(false)
    rename('')
  }
  async function submit() {
    if (!vendor || !basket || !canWrite || disabled || pending || lock.current || stale) return
    const legacy = vendor.key.startsWith('legacy:')
    const sale = {
      seller: vendor.name,
      buyer: editing ? '' : buyer!.name,
      stock: editing ? Number(stock) : basket.stock,
      sold: editing ? 0 : amount,
      price: editing ? Math.round(price * 100) : basket.price!,
      currency: basket.currency.trim(),
      ...(legacy ? {} : { vendor: vendor.key, product: basket.id }),
    }
    const remaining = sale.stock - sale.sold
    const summary = editing
      ? t('desk.listing', { stock: remaining, amount: sale.price / 100, unit: sale.currency })
      : t('desk.sold', {
          buyer: sale.buyer,
          qty: amount,
          total: (sale.price * amount) / 100,
          unit: sale.currency,
          remaining,
        })
    lock.current = true
    wait(true)
    fail(false)
    try {
      const ok = await save({
        version: 1,
        category: 'sale',
        key: basket.key ?? JSON.stringify([vendor.key, basket.id]),
        name: basket.name.trim(),
        scene_key: scene?.key ?? 'free',
        scene_name: scene?.entry.name.slice(0, 400) || t('stage.manual'),
        result:
          vendor.name +
          ' · ' +
          summary +
          (!editing && receiver?.id !== buyer?.id ? ' → ' + receiver?.name : ''),
        ...(!editing && receiver
          ? {
              move: {
                operation: 'buy' as const,
                lot: crypto.randomUUID(),
                recipient: receiver.id,
                payer: buyer?.id,
                quantity: amount,
                origin: vendor.key,
                other: vendor.name,
              },
            }
          : {}),
        detail: '',
        sale,
      })
      if (ok) {
        select(undefined)
        notice(
          editing
            ? basket.name + ' · ' + (remaining ? summary : t('desk.out'))
            : t('desk.pickedUp', { name: receiver?.name, item: basket.name, n: amount }) +
                ' · ' +
                (remaining ? t('desk.left', { n: remaining }) : t('desk.out'))
        )
        if (!editing) manageShelf(false)
      } else fail(true)
    } finally {
      wait(false)
      lock.current = false
    }
  }
  const title = basket
    ? editing
      ? t('desk.stockEdit')
      : t('desk.checkout')
    : vendor
      ? t('desk.trade') + ' · ' + vendor.name
      : t('desk.pickSeller')
  const art = module?.assets?.find(
    (a) =>
      a.kind === 'gallery' &&
      a.id &&
      a.entryId &&
      (basket ? 'module:' + a.entryId === basket.id : source?.id === a.entryId)
  )
  const tools = module?.entries.filter((e) => ['宝藏与物品', '物品', '道具'].includes(e.kind)) ?? []
  const unlisted = tools.filter((e) => !offers.some((o) => o.id === 'module:' + e.id))
  const custom = !!basket?.id.startsWith('custom:') && !basket.key
  if (catalog)
    return createPortal(
      <ContentBrowser
        schemaId={schema}
        contentType={catalog}
        typeDefinition={defs.find((d) => d.name === catalog)}
        labelOverride={t('desk.' + catalog)}
        onClose={() => view(undefined)}
        onChoose={(ref, data) => {
          const item = catalogOffer(ref._ref, String(data.name), data.cost, coin)
          open(offers.find((o) => o.id === item.id) ?? item, true)
        }}
      />,
      document.body
    )
  return createPortal(
    <CharacterDialog
      title={
        <InteractionTitle
          icon={basket ? <LuShoppingBag /> : <LuStore />}
          title={basket || !vendor ? title : t('desk.trade')}
          name={basket ? basket.name : vendor?.name}
          quantity={basket && !editing && goodAmount ? amount : undefined}
          photo={art}
        />
      }
      maxWidth={basket ? 520 : 600}
      onClose={pending ? undefined : close}
    >
      {(dismiss) => (
        <div className="market hosting-fields desk-form">
          {!vendor ? (
            <div key="sellers" className="market-page fade-in">
              {sellers.map((v, i) => (
                <button
                  key={v.key}
                  type="button"
                  ref={i === 0 ? focus : undefined}
                  className="market-person"
                  onClick={() => changeSeller(v)}
                >
                  <LuUserRound />
                  <span>
                    <strong>{v.name}</strong>
                    {v.caption && <small>{v.caption}</small>}
                    {sellers.some((o) => v.key !== o.key && o.name === v.name) && (
                      <small>#{v.key.slice(-9, -2)}</small>
                    )}
                  </span>
                  {v.listed && <LuStore />}
                  <LuChevronRight />
                </button>
              ))}
              <details open={!sellers.length}>
                <summary>{t('desk.localSeller')}</summary>
                <form
                  className="desk-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (newSeller.trim())
                      changeSeller({ key: 'local:' + crypto.randomUUID(), name: newSeller.trim() })
                  }}
                >
                  <input
                    style={inputStyle}
                    value={newSeller}
                    required
                    maxLength={100}
                    placeholder={t('desk.seller')}
                    aria-label={t('desk.seller')}
                    onChange={(e) => rename(e.target.value)}
                  />
                  <button style={submitBtn} disabled={!newSeller.trim()}>
                    {t('desk.enterShop')}
                  </button>
                </form>
              </details>
            </div>
          ) : basket ? (
            <form
              className="market-page market-checkout fade-in"
              key="sale"
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
            >
              <fieldset disabled={pending}>
                <div className="desk-row market-tools">
                  <button
                    ref={focus}
                    type="button"
                    style={cancelBtn}
                    onClick={() => {
                      select(undefined)
                      fail(false)
                    }}
                  >
                    <LuArrowLeft />
                    {t('desk.merchantStall', { name: vendor.name })}
                  </button>
                  {!editing && (
                    <span className="market-availability">
                      <LuPackage />
                      {t('desk.stockChange')} {basket.stock}
                      {goodAmount && (
                        <>
                          <LuArrowRight />
                          <b
                            title={
                              amount === basket.stock
                                ? t('desk.lastUnit')
                                : t('desk.after', { n: basket.stock - amount })
                            }
                          >
                            {basket.stock - amount}
                          </b>
                        </>
                      )}
                    </span>
                  )}
                </div>
                {editing ? (
                  <>
                    {custom && (
                      <label>
                        {t('desk.product')}
                        <input
                          style={inputStyle}
                          value={basket.name}
                          required
                          maxLength={120}
                          onChange={(e) => select({ ...basket, name: e.target.value })}
                        />
                      </label>
                    )}
                    <div className="desk-pair">
                      <label>
                        {t('desk.price')}
                        <input
                          style={inputStyle}
                          inputMode="decimal"
                          required
                          value={cost}
                          onChange={(e) => setCost(e.target.value)}
                        />
                      </label>
                      <label>
                        {t('desk.currency')}
                        <input
                          style={inputStyle}
                          required
                          maxLength={30}
                          value={basket.currency}
                          onChange={(e) => select({ ...basket, currency: e.target.value })}
                        />
                      </label>
                    </div>
                    <label>
                      {t('desk.onHand')}
                      <input
                        style={inputStyle}
                        inputMode="numeric"
                        required
                        value={stock}
                        onChange={(e) => units(e.target.value)}
                      />
                    </label>
                    {stock === '0' && <div role="status">{t('desk.delisted')}</div>}
                  </>
                ) : (
                  <>
                    {basket.stock > 1 && (
                      <div className="checkout-line">
                        <span>
                          {t('desk.each')} · {money(basket.price!, basket.currency)}
                        </span>
                        <ItemQuantity value={quantity} max={basket.stock} onChange={count} />
                      </div>
                    )}
                    <CharacterChoice
                      title={t('desk.receiving')}
                      value={recipient}
                      onChange={(id, added) => {
                        who(id)
                        if (added) refresh(revision + 1)
                      }}
                    />
                    <details className="extra-choice event-extra">
                      <summary>
                        <LuCoins />
                        {t('desk.paidBy')}
                        <strong>{buyer?.name ?? t('desk.samePerson')}</strong>
                        <LuChevronDown />
                      </summary>
                      <CharacterChoice
                        optional
                        title={t('desk.buyer')}
                        value={payer}
                        onChange={(id, added) => {
                          pays(id)
                          if (added) refresh(revision + 1)
                        }}
                      />
                    </details>
                    {!goodAmount && (
                      <div role="alert">
                        {amount > basket.stock ? t('desk.over') : t('desk.minQty')}
                      </div>
                    )}
                  </>
                )}
                {(error || stale) && (
                  <div role="alert">{t(stale ? 'desk.stale' : 'hosting.conflict')}</div>
                )}
                <div className="desk-row desk-submit">
                  {editing ? (
                    <button
                      type="button"
                      className="event-quiet"
                      style={cancelBtn}
                      onClick={dismiss}
                    >
                      {t('common.cancel')}
                    </button>
                  ) : (
                    <div className="bill-total">
                      <div>
                        {t('desk.sumDue')}{' '}
                        <strong>
                          {goodAmount ? money(basket.price! * amount, basket.currency) : '—'}
                        </strong>
                      </div>
                      <span>{t('desk.manualCoin')}</span>
                    </div>
                  )}
                  {!editing && receiver && receiver.schema_ref !== 'guest' && (
                    <strong role="status">{t('desk.sheetMove')}</strong>
                  )}
                  <button
                    style={submitBtn}
                    type="submit"
                    disabled={!canWrite || pending || disabled || stale}
                  >
                    <LuCheck />
                    {t(editing ? 'desk.stockDone' : 'desk.tradeDone')}
                  </button>
                </div>
              </fieldset>
            </form>
          ) : (
            <div className="market-page fade-in" key={vendor.key}>
              <div className="desk-row market-tools">
                <button type="button" style={cancelBtn} ref={focus} onClick={() => changeSeller()}>
                  <LuUserRound />
                  {t('desk.switchSeller')}
                </button>
                <button
                  type="button"
                  style={cancelBtn}
                  aria-expanded={manage}
                  onClick={() => manageShelf(!manage)}
                >
                  {manage ? <LuArrowLeft /> : <LuPackage />}
                  {t(manage ? 'desk.backShelf' : 'desk.manage')}
                </button>
              </div>
              {feedback && (
                <div className="market-feedback" role="status">
                  <LuCheck />
                  {feedback}
                </div>
              )}
              {manage && (
                <div className="market-config fade-in">
                  <div className="desk-row">
                    <select
                      aria-label={t('desk.catalog')}
                      style={inputStyle}
                      value={schema}
                      onChange={(e) => version(e.target.value)}
                    >
                      <option value="dnd-5e-2014">D&D 2014</option>
                      <option value="dnd-5e-2024">D&D 2024</option>
                    </select>
                    <button style={cancelBtn} type="button" onClick={() => view('item')}>
                      <LuBookOpen />
                      {t('desk.item')}
                    </button>
                    <button style={cancelBtn} type="button" onClick={() => view('magic_item')}>
                      <LuSparkles />
                      {t('desk.magic_item')}
                    </button>
                    <button
                      style={cancelBtn}
                      type="button"
                      onClick={() =>
                        open(
                          {
                            id: 'custom:' + crypto.randomUUID(),
                            name: '',
                            currency: coin,
                            price: null,
                            stock: 1,
                          },
                          true
                        )
                      }
                    >
                      <LuPlus />
                      {t('desk.manualProduct')}
                    </button>
                  </div>
                  {unlisted.length > 0 && (
                    <details>
                      <summary>
                        {t('desk.fromModule')} · {unlisted.length}
                      </summary>
                      <div className="desk-row">
                        {unlisted.map((e) => (
                          <button
                            type="button"
                            style={cancelBtn}
                            key={e.id}
                            onClick={() =>
                              open(
                                {
                                  id: 'module:' + e.id,
                                  name: e.name,
                                  price: null,
                                  currency: coin,
                                  stock: 1,
                                },
                                true
                              )
                            }
                          >
                            <LuPlus />
                            {e.name}
                          </button>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}
              <div className="market-head">
                <LuStore />
                {ordinary ? t('desk.commonStock') : t('desk.goods')} · {offers.length - soldOut}
                {soldOut > 0 && <small>{t('desk.emptyCount', { n: soldOut })}</small>}
              </div>
              {ordinary && failed && <div role="alert">{t('desk.missingCatalog')}</div>}
              {visible.map((item) => (
                <div className="market-offer" key={item.id}>
                  <LuPackage />
                  <div>
                    <strong>{item.name}</strong>
                    <small>{item.stock ? t('desk.left', { n: item.stock }) : t('desk.out')}</small>
                  </div>
                  <span>
                    {item.price == null ? t('desk.unpriced') : money(item.price, item.currency)}
                  </span>
                  <button
                    className="market-action"
                    type="button"
                    style={cancelBtn}
                    onClick={() => open(item, manage || item.price == null)}
                    aria-label={
                      t(manage || item.price == null ? 'desk.stockEdit' : 'desk.buy') +
                      ' · ' +
                      item.name
                    }
                  >
                    {manage || item.price == null ? <LuPencil /> : <LuShoppingBag />}
                    {t(manage || item.price == null ? 'desk.adjust' : 'desk.buy')}
                  </button>
                </div>
              ))}
              {!visible.length && (
                <div className="market-empty">
                  {ordinary && loading
                    ? t('hosting.pickLoading')
                    : soldOut
                      ? t('desk.allOut')
                      : t('desk.noStock')}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </CharacterDialog>,
    document.body
  )
}
