import { canCast, needsPreparation } from './spellPreparation'
import GrantFollowups from './GrantFollowups'
import GearEffects from './GearEffects'
import SpellSourceDialog from './SpellSourceDialog'
import { HistoryButton, useInventory } from './InventoryHistory'
import { useContext, useState, useRef, Fragment } from 'react'
import type { CSSProperties, ButtonHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { LuSearch, LuTrash2, LuPencil, LuCheck, LuSquarePen } from 'react-icons/lu'
import ContentBrowser from './ContentBrowser'
import type { ContentRefValue } from './ContentBrowser'
import FieldRenderer from './FieldRenderer'
import { EntryActions, CustomEditor, customType, withoutSource } from './CustomEntry'
import ContentEntryDetail from './ContentEntryDetail'
import EntryOriginMarker from './EntryOriginMarker'
import type { ContentFieldDefinition, ContentTypeDefinition } from './ContentEntryDetail'
import { ghostBtn, iconBtn, fieldLabel } from './characterStyles'
import { entryRow, perEntryState, startEntryRow } from './entryRows'
import { SheetFormulaContext } from './sheetFormulaContext'

type EntryValues = Record<string, unknown>

export interface ContentListFieldProps {
  spellLevel?: (row: ContentRefValue) => number
  mobileSpellList?: boolean
  preparedOnly?: boolean
  filterLevel?: number
  virtualStart?: number
  spellSource?: (row: ContentRefValue) => string
  spellOrder?: Map<string, number>
  name: string
  definition?: ContentFieldDefinition
  value?: unknown
  // Resolved catalog entries, keyed by id.
  entries?: Record<string, unknown>
  schemaId?: string
  typeDefinition?: ContentTypeDefinition
  onChange?: (value: ContentRefValue[]) => void
  readOnly?: boolean
  hideLabel?: boolean
}

/**
 * Many picks from the catalog — spells known, feats, cyberware.
 *
 * Each row stores `{_ref, _source}` plus the character's own `_per` notes
 * (prepared, equipped, uses remaining), which are ordinary fields the schema
 * declares as `per_entry_fields` and which render through `FieldRenderer` like
 * anything else. A per-entry field's `visible_if` and `disabled_if` read the
 * row (the entry with those notes on top) as `row` beside the character: an
 * "attuned" box only on items that need attunement.
 *
 * `allow_freeform` adds an `_inline` row: something the player types rather
 * than picks. That is the escape hatch that keeps the catalog optional — a
 * player who wants to write their own list never has to open the browser.
 */
export default function ContentListField({
  spellLevel,
  mobileSpellList,
  preparedOnly,
  filterLevel,
  virtualStart = Infinity,
  spellOrder,
  spellSource,
  name,
  definition = {},
  value,
  entries = {},
  schemaId,
  typeDefinition = {},
  onChange,
  readOnly = false,
  hideLabel = false,
}: ContentListFieldProps) {
  const { t } = useTranslation()
  const [sourceRow, setSourceRow] = useState<number | string>()
  const [editingSpells, setEditingSpells] = useState(false)
  const compactSpells = mobileSpellList && !readOnly && !editingSpells
  const hideActions = readOnly || compactSpells
  const listButton = { ...ghostBtn, fontSize: 12, padding: mobileSpellList ? '6px' : '6px 12px' }
  const [editing, setEditing] = useState<number>()
  const [pendingOrigin, setPendingOrigin] = useState<unknown>()
  const [changedDetails, setChangedDetails] = useState(false)
  const [draft, setDraft] = useState<ContentRefValue>()
  const [browsing, setBrowsing] = useState(false)
  // Catalog spells can move between virtual and stored rows when prepared.
  const [open, setOpen] = useState(() => new Set<number | string>())
  // The character as formulas read it, from the sheet this list is drawn in.
  const sheet = useContext(SheetFormulaContext)

  const rows: ContentRefValue[] = Array.isArray(value) ? value : []
  const sourceIndex =
    typeof sourceRow === 'string' ? rows.findIndex((row) => row._ref === sourceRow) : sourceRow
  const perFields = definition.per_entry_fields || {}
  const cocWeapons =
    name === 'weapons' &&
    !!perFields.ammo_left &&
    definition.display_columns?.includes('malfunction')
  const perLabel = (key: string, label?: string) =>
    cocWeapons && key === 'ammo_left' && label === '装弹量' ? '剩余' : label || key
  const compactInventory =
    (name === 'equipment' || name === 'magic_items') &&
    definition.display_columns?.length === 2 &&
    perFields.qty &&
    (perFields.equipped || perFields.attuned)
  const showOrigin = ['feature', 'trait'].includes(definition.content_type || '')
  // `display_columns` draws the list as a table of the entries' own properties
  // - a spell's level, casting time and range - the way a printed sheet lists
  // them. Without it, each row is a name and a one-line summary.
  const columns = (definition.display_columns || []).map((column) =>
    typeof column === 'string'
      ? { key: column, label: typeDefinition.fields?.[column]?.label || column }
      : column
  )

  // What a per-entry field's formulas read beside the row: the sheet, or this
  // list alone when it is drawn outside one.
  const scope = sheet || { [name]: rows, _entries: entries }
  const subclassPick = sheet?.subclass as ContentRefValue | undefined
  const subclassEntry = subclassPick?._inline
    ? subclassPick
    : (entries[subclassPick?._ref || ''] as EntryValues | undefined)
  const subclassIds = new Set(
    String(subclassEntry?.grants_all || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  )
  const featureGroup = definition.featureGroup
  const groupedRows = rows
    .map((row, index) => {
      const entry = row?._inline ? row : (entries[row?._ref || ''] as EntryValues | undefined)
      const group =
        entry?.subclass ||
        row?._per?.subclass ||
        (row?._inline && row.origin === '子职业') ||
        subclassIds.has(String(row?._ref || row?._customOf || ''))
          ? 'subclassFeatures'
          : 'classFeatures'
      return { row, index, group }
    })
    .filter(({ group }) => !featureGroup || group === featureGroup)
    .filter(
      ({ row, index }) =>
        !preparedOnly || (mobileSpellList && editing === index) || canCast(row, entries)
    )
    .filter(({ row }) => filterLevel === undefined || spellLevel?.(row) === filterLevel)
  if (spellLevel) {
    const order = (row: ContentRefValue) => spellOrder?.get(row._ref || '') ?? -1
    groupedRows.sort((a, b) => spellLevel(a.row) - spellLevel(b.row) || order(a.row) - order(b.row))
  }
  if (definition.group_features && !featureGroup) {
    groupedRows.sort(
      (a, b) => Number(a.group === 'subclassFeatures') - Number(b.group === 'subclassFeatures')
    )
  }

  // A new row starts from its per-entry fields' `default` and `default_from`.
  const add = (picked: ContentRefValue, entry?: EntryValues) => {
    // Picking something already on the sheet is a no-op rather than a duplicate
    // row: two copies of the same spell is never what was meant.
    if (rows.some((row) => row?._ref === picked._ref || row?._customOf === picked._ref)) return
    onChange?.([...rows, startEntryRow(definition, picked, entry, scope)])
  }

  // A new custom entry opens straight away, ready to be named.
  const addInline = () => {
    onChange?.([...rows, startEntryRow(definition, { _inline: true, name: '' }, null, scope)])
    setDraft(undefined)
    setPendingOrigin(undefined)
    setEditing(Math.min(rows.length, virtualStart))
    setOpen((prev) => new Set(prev).add(Math.min(rows.length, virtualStart)))
  }

  const resetRows = () => {
    setOpen(new Set())
    setEditing(undefined)
    setDraft(undefined)
  }

  const [target, setTarget] = useState<number>()
  function moveItem(from: number, to: number) {
    setTarget(undefined)
    if (from === to || to < 0 || to >= rows.length || readOnly || editing !== undefined) return
    const next = rows.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    resetRows()
    onChange?.(next)
  }
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  function sortEvents(index: number): ButtonHTMLAttributes<HTMLButtonElement> {
    if (!compactInventory || readOnly || editing !== undefined || rows.length < 2) return {}
    return {
      className: 'sortable-name',
      title: '拖动名称排序，或用上下方向键移动',
      'aria-keyshortcuts': 'ArrowUp ArrowDown',
      onKeyDown(e) {
        if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return
        e.preventDefault()
        const next = index + (e.key === 'ArrowDown' ? 1 : -1)
        const table = e.currentTarget.closest('table')
        moveItem(index, next)
        requestAnimationFrame(() =>
          table
            ?.querySelector<HTMLButtonElement>('[data-gear-index="' + next + '"] .sortable-name')
            ?.focus()
        )
      },
      onPointerDown(e) {
        if (e.button !== 0 || !e.isPrimary) return
        drag.current = { x: e.clientX, y: e.clientY, moved: false }
        e.currentTarget.setPointerCapture(e.pointerId)
      },
      onPointerMove(e) {
        const start = drag.current
        if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return
        if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 7) return
        start.moved = true
        const tr = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest<HTMLTableRowElement>('tr[data-gear-index]')
        setTarget(
          tr && tr.closest('table') === e.currentTarget.closest('table')
            ? Number(tr.dataset.gearIndex)
            : undefined
        )
      },
      onPointerCancel() {
        drag.current = null
        setTarget(undefined)
      },
      onPointerUp() {
        if (drag.current?.moved) moveItem(index, target ?? index)
      },
      onClickCapture(e) {
        if (e.detail && drag.current?.moved) e.stopPropagation()
        drag.current = null
      },
    }
  }
  const inventory = useInventory(name, rows, resetRows)
  const remove = (index: number) => {
    onChange?.(rows.filter((_, i) => i !== index))
    resetRows()
  }
  const toggle = (index: number | string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })

  const setPer = (index: number, key: string, cellValue: unknown) =>
    onChange?.(
      rows.map((row, i) =>
        i === index
          ? {
              ...row,
              _per: {
                ...(row._per || {}),
                [key]: cellValue,
                ...(key === 'prepared' && !cellValue && row._per?.concentrating
                  ? { concentrating: false }
                  : {}),
                ...(key === 'learnedFrom' && cellValue !== row._per?.learnedFrom
                  ? { grantPick: undefined }
                  : {}),
                ...(row._per?.item_spell_active &&
                (((key === 'equipped' || key === 'attuned') && !cellValue) ||
                  (key === 'qty' && !Number(cellValue)))
                  ? { item_spell_active: false }
                  : {}),
              },
            }
          : row
      )
    )

  const setInline = (index: number, key: string, cellValue: unknown) =>
    onChange?.(rows.map((row, i) => (i === index ? { ...row, [key]: cellValue } : row)))

  // Each row's per-entry fields: drawn or not, editable or not. A field hidden
  // on every row takes no column.
  const conditional = Object.values(perFields).some(
    (perDefinition) => perDefinition.visible_if || perDefinition.disabled_if
  )
  const states = rows.map((row) => {
    const read = conditional ? entryRow(definition, row, scope, entries) : null
    return Object.fromEntries(
      Object.entries(perFields).map(([key, perDefinition]) => [
        key,
        perEntryState(perDefinition, read, scope),
      ])
    )
  })
  const extras = Object.entries(perFields).filter(
    ([key]) => compactInventory && /^(extra_|weapon_base|weapon_dice|item_spell)/.test(key)
  )
  const perShown = Object.entries(perFields)
    .filter(([key]) => !compactSpells || key !== 'prepared')
    .filter(([key]) => !extras.some(([extra]) => key === extra))
    .filter(
      ([key, perDefinition]) =>
        !perDefinition.visible_if || states.some((state) => state[key].shown)
    )

  if (cocWeapons) {
    const capacity = columns.findIndex(
      (column) => column.key === 'ammo' && column.label === '装弹量'
    )
    if (capacity >= 0) columns[capacity] = { ...columns[capacity], label: '容量' }
  }

  const cell: CSSProperties = { padding: '6px 6px', fontSize: 12, verticalAlign: 'middle' }
  const perCells = (row: ContentRefValue, index: number) =>
    perShown.map(([key, perDefinition]) => {
      const { shown, locked } = states[index][key]
      const fixed = readOnly || locked
      return (
        <td
          key={key}
          data-stat={cocWeapons ? perLabel(key, perDefinition.label) : undefined}
          style={{ ...cell, width: perDefinition.type === 'checkbox' ? 1 : 70 }}
        >
          {row.gearSource ? null : key === 'prepared' &&
            spellLevel &&
            !needsPreparation(row, entries) &&
            spellLevel(row) !== 0 ? (
            <span
              style={{ color: 'var(--gold)' }}
              title={t('spellList.alwaysPrepared')}
              aria-label={t('spellList.alwaysPrepared')}
              role="img"
            >
              ✓
            </span>
          ) : shown && !(key === 'prepared' && spellLevel?.(row) === 0) ? (
            <FieldRenderer
              name={`${name}.${index}.${key}`}
              definition={
                cocWeapons
                  ? { ...perDefinition, label: perLabel(key, perDefinition.label) }
                  : perDefinition
              }
              value={row?._per?.[key]}
              onChange={fixed ? undefined : (v) => setPer(index, key, v)}
              readOnly={fixed}
              hideLabel={columns.length > 0}
            />
          ) : null}
        </td>
      )
    })

  return (
    <div className={cocWeapons ? 'gc-content-list coc-list' : 'gc-content-list'}>
      {!readOnly && sourceIndex !== undefined && rows[sourceIndex] && (
        <SpellSourceDialog
          row={rows[sourceIndex]}
          schema={schemaId}
          automatic={spellSource?.(rows[sourceIndex])}
          entries={entries}
          sheet={scope}
          close={() => setSourceRow(undefined)}
          save={(value) => {
            setPer(sourceIndex, 'learnedFrom', value)
            setOpen((prev) => new Set(prev).add(sourceRow!))
            setSourceRow(undefined)
          }}
        />
      )}
      {inventory && (
        <HistoryButton
          inventory={inventory}
          title={name === 'equipment' ? '装备' : '财宝'}
          readOnly={readOnly}
        />
      )}
      {definition.label && !hideLabel ? <div style={fieldLabel}>{definition.label}</div> : null}

      {groupedRows.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 13, margin: '4px 0 8px' }}>
          {t('characters.listEmpty')}
        </p>
      ) : (
        // A table either way: rows separated by rules rather than each drawn as
        // a card, which inside a sheet's own panels became cards within cards.
        <table
          className={
            compactInventory
              ? perShown.length === 3
                ? 'inventory-table inventory-magic'
                : 'inventory-table'
              : undefined
          }
          style={{ width: '100%', borderCollapse: 'collapse' }}
        >
          {columns.length ? (
            <thead>
              <tr>
                <th style={{ ...cell, ...headCell }}>
                  {typeDefinition.fields?.name?.label === '姓名' && definition.allow_freeform
                    ? '名称'
                    : typeDefinition.fields?.name?.label || t('characters.name')}
                </th>
                {columns.map((column) => (
                  <th key={column.key} style={{ ...cell, ...headCell }}>
                    {column.label}
                  </th>
                ))}
                {perShown.map(([key, perDefinition]) => (
                  <th key={key} style={{ ...cell, ...headCell }}>
                    {perLabel(key, perDefinition.label)}
                  </th>
                ))}
                {showOrigin ? <th style={{ ...cell, ...headCell, width: 1 }} /> : null}
                {hideActions ? null : <th style={{ ...cell, ...headCell, width: 1 }} />}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {groupedRows.map(({ row, index, group }, position) => {
              const entry = (row?._ref ? entries[row._ref] : null) as EntryValues | null | undefined
              const missing = !!row?._ref && !entry
              const openKey = spellLevel && row?._ref ? row._ref : index
              const expanded = open.has(openKey)
              const highlighted = mobileSpellList && perFields.prepared && canCast(row, entries)
              const availability = highlighted
                ? t(
                    row._per?.prepared || row._per?.alwaysPrepared
                      ? 'spellList.prepared'
                      : 'spellList.noPreparation'
                  )
                : undefined
              const nameProps = highlighted
                ? {
                    style: { color: 'var(--gold)' },
                  }
                : undefined
              const detail = entry || (row?._inline ? row : null)
              const summary = !columns.length && detail ? summaryOf(detail, typeDefinition) : ''
              const repeatsOrigin =
                definition.content_type === 'trait' && summary === (detail?.race || detail?.species)
              return (
                <Fragment key={row?._ref || `inline-${index}`}>
                  {!featureGroup &&
                  definition.group_features &&
                  (position === 0 || groupedRows[position - 1].group !== group) ? (
                    <tr>
                      <td
                        colSpan={
                          1 +
                          columns.length +
                          perShown.length +
                          (showOrigin ? 1 : 0) +
                          (hideActions ? 0 : 1)
                        }
                        style={{ ...cell, color: 'var(--text-muted)', fontSize: 12 }}
                      >
                        {t(`characters.${group}`)}
                      </td>
                    </tr>
                  ) : null}
                  <tr
                    data-gear-index={compactInventory ? index : undefined}
                    className={
                      target === index ? 'gear-target' : cocWeapons ? 'coc-entry' : undefined
                    }
                    style={{ borderBottom: expanded ? 'none' : '1px solid var(--border)' }}
                  >
                    <td style={cell}>
                      {row?._inline ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (expanded && editing === index) {
                              setEditing(undefined)
                              setDraft(undefined)
                            }
                            toggle(openKey)
                          }}
                          aria-expanded={expanded}
                          aria-label={t(
                            expanded ? 'characters.hideEntry' : 'characters.showEntry',
                            {
                              name: row.name || t('characters.customEntry'),
                            }
                          )}
                          {...sortEvents(index)}
                          aria-description={availability}
                          style={nameButton}
                        >
                          <span style={{ display: 'block', fontWeight: 600, fontSize: 13 }}>
                            <span
                              aria-hidden="true"
                              style={{ marginRight: 4, color: 'var(--text-muted)' }}
                            >
                              {expanded ? '▾' : '▸'}
                            </span>
                            <span {...nameProps}>{row.name || t('characters.customEntry')}</span>
                            {!!row.gearSource && (
                              <span className="gear-origin">{String(row.gearSource)}</span>
                            )}
                          </span>
                          {summary && !repeatsOrigin ? (
                            <span
                              style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)' }}
                            >
                              {summary}
                            </span>
                          ) : null}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (expanded && editing === index) {
                              setEditing(undefined)
                              setDraft(undefined)
                            }
                            toggle(openKey)
                          }}
                          aria-expanded={expanded}
                          aria-label={t(
                            expanded ? 'characters.hideEntry' : 'characters.showEntry',
                            {
                              name: (entry?.name as string | undefined) || row?._ref,
                            }
                          )}
                          {...sortEvents(index)}
                          aria-description={availability}
                          style={nameButton}
                        >
                          <span style={{ display: 'block', fontWeight: 600, fontSize: 13 }}>
                            {/* Its own element, so the name stays a clean text on its
                                own - for a screen reader, and for finding it. */}
                            <span
                              aria-hidden="true"
                              style={{ marginRight: 4, color: 'var(--text-muted)' }}
                            >
                              {expanded ? '▾' : '▸'}
                            </span>
                            <span {...nameProps}>
                              {(entry?.name as string | undefined) || row?._ref}
                            </span>
                            {missing ? (
                              <span
                                style={{ color: 'var(--warning)', fontSize: 11, marginLeft: 6 }}
                              >
                                {t('characters.entryMissing')}
                              </span>
                            ) : null}
                          </span>
                          {entry && summary && !repeatsOrigin ? (
                            <span
                              style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)' }}
                            >
                              {summary}
                            </span>
                          ) : null}
                        </button>
                      )}
                    </td>
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        data-empty={
                          compactInventory && formatCell(detail?.[column.key]) === '—'
                            ? true
                            : undefined
                        }
                        data-stat={cocWeapons ? column.label : undefined}
                        style={{ ...cell, color: 'var(--text-dim)' }}
                      >
                        {formatCell(detail?.[column.key])}
                      </td>
                    ))}
                    {perCells(row, index)}
                    {showOrigin ? (
                      <td style={{ ...cell, width: 1, textAlign: 'right' }}>
                        <EntryOriginMarker contentType={definition.content_type} entry={detail} />
                      </td>
                    ) : null}
                    {hideActions ? null : index >= virtualStart ? (
                      <td style={{ ...cell, width: 1 }}>
                        {spellLevel && !row.gearSource && (
                          <EntryActions source={() => setSourceRow(openKey)} />
                        )}
                      </td>
                    ) : (
                      <td style={{ ...cell, width: 1 }}>
                        {spellLevel || definition.allow_freeform || row._inline ? (
                          <EntryActions
                            source={spellLevel ? () => setSourceRow(openKey) : undefined}
                            mark={
                              inventory && Number(row._per?.qty ?? 1) > 0
                                ? (action) =>
                                    inventory.mark(
                                      index,
                                      String(
                                        detail?.name || row._ref || t('characters.customEntry')
                                      ),
                                      action
                                    )
                                : undefined
                            }
                            remove={() => remove(index)}
                            edit={
                              !detail || (!definition.allow_freeform && !row._inline)
                                ? undefined
                                : () => {
                                    setChangedDetails(false)
                                    setDraft(
                                      entry
                                        ? withoutSource(
                                            Object.fromEntries(
                                              Object.entries(entry).filter(
                                                ([k]) => k === 'name' || typeDefinition.fields?.[k]
                                              )
                                            )
                                          )
                                        : undefined
                                    )
                                    setPendingOrigin(undefined)
                                    setEditing(index)
                                    setOpen((prev) => new Set(prev).add(openKey))
                                  }
                            }
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => remove(index)}
                            aria-label={t('characters.removeEntry')}
                            title={t('characters.removeEntry')}
                            style={iconBtn}
                          >
                            <LuTrash2 size={14} />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                  {expanded && (entry || row?._inline) ? (
                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <td
                        className="gc-expanded-entry"
                        colSpan={
                          1 +
                          columns.length +
                          perShown.length +
                          (showOrigin ? 1 : 0) +
                          (hideActions ? 0 : 1)
                        }
                      >
                        {!readOnly && editing === index ? (
                          <CustomEditor
                            key={index}
                            kind={definition.content_type}
                            type={typeDefinition}
                            value={
                              draft ||
                              (pendingOrigin === undefined
                                ? row
                                : { ...row, origin: pendingOrigin })
                            }
                            change={(k, v) =>
                              draft
                                ? (setChangedDetails(true), setDraft({ ...draft, [k]: v }))
                                : featureGroup && k === 'origin'
                                  ? setPendingOrigin(v)
                                  : setInline(index, k, v)
                            }
                            cancel={
                              draft
                                ? () => {
                                    setEditing(undefined)
                                    setDraft(undefined)
                                  }
                                : undefined
                            }
                            done={() => {
                              if (draft) {
                                const copy =
                                  compactInventory && !changedDetails
                                    ? { ...row, _per: draft._per ?? row._per }
                                    : {
                                        ...draft,
                                        _inline: true,
                                        _customOf: row._ref,
                                        _per: draft._per ?? row._per,
                                      }
                                onChange?.(rows.map((item, i) => (i === index ? copy : item)))
                                setOpen(new Set([index]))
                              } else if (pendingOrigin !== undefined) {
                                setInline(index, 'origin', pendingOrigin)
                              }
                              setEditing(undefined)
                              setDraft(undefined)
                            }}
                            createsCopy={!compactInventory || changedDetails}
                          >
                            {extras.length > 0 && detail && (
                              <div style={{ gridColumn: '1 / -1' }}>
                                <GearEffects
                                  item={{ ...detail, ...draft }}
                                  schemaId={schemaId}
                                  per={draft?._per ?? row._per ?? {}}
                                  save={(patch) => {
                                    const per = { ...(draft?._per ?? row._per), ...patch }
                                    if (draft) setDraft({ ...draft, _per: per })
                                    else setInline(index, '_per', per)
                                  }}
                                />
                              </div>
                            )}
                          </CustomEditor>
                        ) : (
                          <>
                            {extras.length > 0 && detail && (
                              <GearEffects item={detail} schemaId={schemaId} per={row._per ?? {}} />
                            )}
                            <ContentEntryDetail
                              schemaId={schemaId}
                              entry={{ data: entry || withoutSource(row) }}
                              originType={definition.content_type}
                              concentrating={row._per?.concentrating === true}
                              spellSource={
                                spellLevel
                                  ? String(
                                      row._per?.learnedFrom ||
                                        spellSource?.(row) ||
                                        t('spellList.unset')
                                    )
                                  : undefined
                              }
                              shownKeys={columns
                                .map((column) => column.key)
                                .filter((key) => !spellLevel || key !== 'components')}
                              typeDefinition={
                                entry
                                  ? typeDefinition
                                  : customType(typeDefinition, definition.content_type)
                              }
                            />
                          </>
                        )}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}

      {!readOnly &&
        ['feats', 'features', 'optional_features', 'species_traits', 'racial_traits'].includes(
          name
        ) && (
          <GrantFollowups
            sources={groupedRows.map(({ row }) => String(row._ref || row._customOf || ''))}
          />
        )}
      {readOnly || featureGroup === 'subclassFeatures' ? null : (
        <div
          className={mobileSpellList ? 'spell-mobile-actions' : undefined}
          style={{ display: 'flex', gap: 8, marginTop: 8 }}
        >
          <button type="button" onClick={() => setBrowsing(true)} style={listButton}>
            <LuSearch size={13} />
            {definition.catalog_label || t('characters.browseCatalog')}
          </button>
          {definition.allow_freeform ? (
            <button type="button" onClick={addInline} style={listButton}>
              <LuPencil size={13} />
              {t('characters.addCustom')}
            </button>
          ) : null}
          {mobileSpellList && (
            <button
              type="button"
              aria-pressed={editingSpells}
              onClick={() => setEditingSpells(!editingSpells)}
              style={{
                ...listButton,
                ...(editingSpells && {
                  color: 'var(--gold)',
                  border: '1px solid var(--gold)',
                  background: 'color-mix(in srgb, var(--gold) 10%, transparent)',
                }),
              }}
            >
              {editingSpells ? <LuCheck size={13} /> : <LuSquarePen size={13} />}
              {t(editingSpells ? 'common.done' : 'common.edit')}
            </button>
          )}
        </div>
      )}

      {browsing ? (
        <ContentBrowser
          schemaId={schemaId!}
          contentType={definition.content_type!}
          typeDefinition={typeDefinition}
          labelOverride={definition.catalog_label}
          multiple
          chosen={rows.map((row) => (row._customOf ? { _ref: String(row._customOf) } : row))}
          entryNote={definition.entry_note}
          fixedFilters={definition.catalog_filters}
          onChoose={add}
          onClose={() => setBrowsing(false)}
        />
      ) : null}
    </div>
  )
}

const headCell: CSSProperties = {
  // A column heading stays on one line - "Prep" wrapped to "PR / EP" in a
  // column sized to its checkbox.
  whiteSpace: 'nowrap',
  textAlign: 'left',
  fontSize: 10,
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
  color: 'var(--text-muted)',
  borderBottom: '1px solid var(--border)',
}

const nameButton: CSSProperties = {
  background: 'none',
  border: 'none',
  padding: 0,
  color: 'var(--text)',
  textAlign: 'left',
  cursor: 'pointer',
  font: 'inherit',
  width: '100%',
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (value === true) return '✓'
  if (value === false) return '—'
  return Array.isArray(value) ? value.join(', ') : String(value)
}

// The one-line summary a row shows beneath its name, from the content type's
// own `compact_display` template.
function summaryOf(entry: EntryValues, typeDefinition: ContentTypeDefinition): string {
  const template = typeDefinition.compact_display
  if (!template) return ''
  return template
    .replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, key: string) => {
      const value = entry[key]
      if (value === null || value === undefined || value === false) return ''
      if (value === true) return 'yes'
      return Array.isArray(value) ? value.join(', ') : String(value)
    })
    .trim()
}
