import useDialogFocus from '../../hooks/useDialogFocus'
import SubclassPreview from './SubclassPreview'
import { useState, useEffect, useCallback, useContext, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { LuSearch, LuX, LuCheck, LuPlus } from 'react-icons/lu'
import { content as contentApi } from '../../api'
import type { Schema } from '../../api'
import Spinner from '../Spinner'
import ContentEntryDetail from './ContentEntryDetail'
import EntryOriginMarker from './EntryOriginMarker'
import type { ContentTypeDefinition } from './ContentEntryDetail'
import { goldBtn, ghostBtn, iconBtn, fieldInput, fieldLabel, card } from './characterStyles'
import {
  entryNoteText,
  noteEntry,
  parseEntryNote,
  SheetFormulaContext,
} from './sheetFormulaContext'

type CatalogEntry = Schema<'CatalogEntry'>
const pickerLabels: Record<string, string> = {
  pick_kind: '细分类型',
  pick_price: '财宝价值',
  pick_ability: '可提升属性',
  pick_requirement: '先决条件',
  pick_theme: '主题',
  pick_spell: '法术获取',
}

type Facets = NonNullable<Schema<'CatalogResponse'>['filters_available']>

/**
 * A content_ref/content_list value: a reference to a catalog entry (`_ref`,
 * `_source`) or a freeform `_inline` entry, plus the character's own `_per`
 * notes on it.
 */
export interface ContentRefValue {
  _ref?: string
  _source?: string
  _inline?: boolean
  _per?: Record<string, unknown>
  name?: string
  [key: string]: unknown
}

export interface ContentBrowserProps {
  warningFor?: (entry: CatalogEntry) => string
  schemaId: string
  contentType: string
  typeDefinition?: ContentTypeDefinition
  multiple?: boolean
  chosen?: (ContentRefValue | null | undefined)[]
  // The field's `entry_note`: a formula shown beside each entry's name,
  // reading the entry as `entry` beside the character.
  entryNote?: unknown
  fixedFilters?: Record<string, string>
  labelOverride?: string
  // The reference to store, and the picked entry's own properties.
  onChoose?: (ref: { _ref: string; _source: string }, entry: Record<string, unknown>) => void
  onClose?: () => void
}

/**
 * The catalog picker: search, filter, and choose entries for a sheet.
 *
 * Opened by `content_ref` (pick one) and `content_list` (pick many), and the
 * same component serves both — `multiple` only changes whether choosing an
 * entry closes the dialog or accumulates.
 *
 * Search and filtering happen server-side. The catalog may hold thousands of
 * entries, so paging through them in the browser would mean shipping the whole
 * 5e spell list to render a picker.
 */
export default function ContentBrowser({
  schemaId,
  contentType,
  typeDefinition = {},
  multiple = false,
  chosen = [],
  entryNote,
  fixedFilters,
  warningFor,
  labelOverride,
  onChoose,
  onClose,
}: ContentBrowserProps) {
  const { t } = useTranslation()
  const sheet = useContext(SheetFormulaContext)
  const note = useMemo(() => parseEntryNote(entryNote), [entryNote])
  const [entries, setEntries] = useState<CatalogEntry[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [facets, setFacets] = useState<Facets>({})
  const [withoutParent, setWithoutParent] = useState<Record<string, boolean>>({})
  const optional =
    contentType === 'rule' &&
    fixedFilters?.category === 'optionalfeature' &&
    ['dnd-5e-2014', 'dnd-5e-2024'].includes(schemaId)
  const [filters, setFilters] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {}
    if (!optional) return initial
    const resolved = sheet?._entries as Record<string, ContentRefValue> | undefined
    const pickName = (key: string) => {
      const pick = sheet?.[key] as ContentRefValue | undefined
      return (pick?._ref && resolved?.[pick._ref]?.name) || pick?.name
    }
    const klass = pickName('klass')
    const subclass = pickName('subclass')
    if (klass) initial.option_class = klass
    if (klass && subclass) initial.option_subclass = subclass
    return initial
  })
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [detail, setDetail] = useState<CatalogEntry | null>(null)

  const searchRef = useRef<HTMLInputElement>(null)
  const requestId = useRef(0)

  const load = useCallback(async () => {
    const current = ++requestId.current
    setLoading(true)
    setError('')
    const browse = () =>
      contentApi.browse(schemaId, contentType, {
        search,
        page,
        filters: { ...filters, ...fixedFilters },
      })
    try {
      const request = async (attempt = 0): ReturnType<typeof browse> => {
        try {
          return await browse()
        } catch (error) {
          const delay = [1000, 2000, 4000, 5000][attempt]
          if (!optional || !(error instanceof TypeError) || !delay || current !== requestId.current)
            throw error
          await new Promise((resolve) => setTimeout(resolve, delay))
          if (current !== requestId.current) throw error
          return request(attempt + 1)
        }
      }
      const result = await request()
      if (current !== requestId.current) return
      if (optional && filters.option_class) {
        const available = result.filters_available
        const klass = filters.option_class
        if (!available?.option_class?.some((item) => item.value === klass)) {
          setFilters({})
          return
        }
        if (
          filters.option_subclass &&
          !available.option_subclass?.some((item) => item.value === filters.option_subclass)
        ) {
          setFilters({ option_class: klass })
          return
        }
      }
      setEntries(result.entries || [])
      setTotal(result.total || 0)
      setFacets(result.filters_available || {})
      setWithoutParent(result.filters_without_parent || {})
      setError('')
    } catch (e) {
      if (current !== requestId.current) return
      setError(
        e instanceof TypeError
          ? t('characters.catalogFailed')
          : (e as Error).message || t('characters.catalogFailed')
      )
    } finally {
      if (current === requestId.current) setLoading(false)
    }
  }, [schemaId, contentType, search, page, filters, fixedFilters, t, optional])

  useEffect(() => {
    void load()
    return () => {
      requestId.current += 1
    }
  }, [load])

  const panelRef = useRef<HTMLDivElement>(null)
  const [closing, setClosing] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)
  const close = useCallback(() => {
    if (closing || !onClose) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.matchMedia)
      return onClose()
    setClosing(true)
    closeTimer.current = window.setTimeout(onClose, 160)
  }, [closing, onClose])
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  useDialogFocus(panelRef, { onClose: close, initialFocusRef: searchRef })

  const chosenIds = new Set(chosen.map((item) => item?._ref).filter(Boolean))
  const dependencies: Record<string, string> = optional
    ? { option_subclass: 'option_class' }
    : typeDefinition.filter_depends || {}
  const visibleFacets = optional
    ? []
    : Object.entries(facets).filter(([field]) => !fixedFilters?.[field])
  const pageSize = 50
  const pages = Math.max(1, Math.ceil(total / pageSize))

  const choose = (entry: CatalogEntry) => {
    const warning = warningFor?.(entry)
    if (warning && !window.confirm(t('upgrade.exception', { name: entry.name, warning }))) return
    // The entry's own properties ride along beside the reference, so a pick
    // with `on_pick` rules can act on it straight away rather than waiting for
    // the sheet to resolve it.
    onChoose?.(
      { _ref: entry.entry_id, _source: entry.source },
      { ...(entry.data || {}), name: entry.name }
    )
    if (!multiple) close()
  }

  const setFilter = (field: string, value: string) => {
    setPage(1)
    setFilters((prev) => {
      const next = { ...prev }
      if (value !== prev[field]) {
        for (const [child, parent] of Object.entries(dependencies)) {
          if (parent === field) delete next[child]
        }
      }
      if (!value) delete next[field]
      else next[field] = value
      return next
    })
  }

  const label = labelOverride || typeDefinition.label_plural || typeDefinition.label || contentType

  return (
    <div
      ref={panelRef}
      className={'grimoire-dialog-scrim' + (closing ? ' is-closing' : '')}
      inert={closing}
      role="dialog"
      aria-modal="true"
      aria-label={t('characters.browseLabel', { label })}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'var(--scrim-strong)',
        zIndex: 1100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div
        className={'grimoire-dialog-panel gc-catalog-panel' + (closing ? ' is-closing' : '')}
        style={{
          background: 'var(--bg-panel)',
          border: '1px solid var(--border)',
          borderRadius: 16,
          width: '100%',
          maxWidth: 900,
          maxHeight: '85dvh',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '16px 20px',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <h2 style={{ margin: 0, fontSize: 16, flex: 1 }}>{label}</h2>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {!loading && !error && t('characters.entryCount', { count: total })}
          </span>
          <button onClick={close} aria-label={t('common.close')} style={iconBtn}>
            <LuX size={18} />
          </button>
        </header>

        {optional && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2,minmax(0,1fr))',
              gap: 12,
              padding: '12px 20px 0',
            }}
          >
            {(['option_class', 'option_subclass'] as const).map((field) => {
              const options = facets[field] || []
              return (
                <select
                  key={field}
                  aria-label={
                    field === 'option_class'
                      ? t('profession.classFilter', 'Class')
                      : t('profession.subclassFilter', 'Subclass')
                  }
                  disabled={
                    !options.length || (field === 'option_subclass' && (loading || !!error))
                  }
                  value={filters[field] || ''}
                  onChange={(event) => setFilter(field, event.target.value)}
                  style={{ ...fieldInput, minWidth: 0 }}
                >
                  <option value="">
                    {field === 'option_class'
                      ? t('profession.allClasses', 'All classes')
                      : t('profession.allSubclasses', 'All subclasses')}
                  </option>
                  {options.map(({ value, count }) => (
                    <option key={String(value)} value={String(value)}>
                      {String(value)} ({count})
                    </option>
                  ))}
                </select>
              )
            })}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, padding: '12px 20px', alignItems: 'center' }}>
          <LuSearch size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          <input
            ref={searchRef}
            value={search}
            onChange={(event) => {
              setPage(1)
              setSearch(event.target.value)
            }}
            placeholder={t('characters.searchCatalog')}
            aria-label={t('characters.searchCatalog')}
            style={{ ...fieldInput, flex: 1 }}
          />
        </div>

        <div className="gc-catalog-body" style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          {visibleFacets.length ? (
            <aside
              className="gc-catalog-filters"
              aria-label={t('characters.filters')}
              style={{
                width: 190,
                flexShrink: 0,
                borderRight: '1px solid var(--border)',
                padding: '0 12px 12px',
                overflowY: 'auto',
              }}
            >
              {!optional && Object.keys(filters).length > 0 && (
                <button
                  type="button"
                  style={{ ...ghostBtn, marginBottom: 10 }}
                  onClick={() => {
                    setPage(1)
                    setFilters({})
                  }}
                >
                  {t('characters.clearCatalogFilters', '清空筛选')}
                </button>
              )}
              {visibleFacets.map(([field, options]) => (
                <div key={field} style={{ marginBottom: 14 }}>
                  <label
                    htmlFor={`facet-${field}`}
                    title={
                      field === 'pick_theme'
                        ? '按专长描述中的关键词归类，可属于多个主题'
                        : undefined
                    }
                    style={fieldLabel}
                  >
                    {typeDefinition.fields?.[field]?.label || pickerLabels[field] || field}
                  </label>
                  <select
                    id={`facet-${field}`}
                    aria-description={
                      field === 'pick_theme'
                        ? '按专长描述中的关键词归类，可属于多个主题'
                        : undefined
                    }
                    disabled={Boolean(
                      dependencies[field] &&
                      facets[dependencies[field]]?.length &&
                      !filters[dependencies[field]] &&
                      !withoutParent[field]
                    )}
                    value={String(
                      options.find(
                        (option) =>
                          String(option.value).trim().toLowerCase() ===
                          (filters[field] || '').trim().toLowerCase()
                      )?.value ??
                        filters[field] ??
                        ''
                    )}
                    onChange={(event) => setFilter(field, event.target.value)}
                    style={fieldInput}
                  >
                    <option value="">{t('characters.filterAny')}</option>
                    {options.map((option) => {
                      // A facet is a column of scalar values.
                      const value = option.value as string | number
                      return (
                        <option key={value} value={value}>
                          {value} ({option.count})
                        </option>
                      )
                    })}
                  </select>
                </div>
              ))}
            </aside>
          ) : null}

          <div
            aria-busy={loading}
            style={{ flex: 1, overflowY: 'auto', padding: '0 20px 12px', minWidth: 0 }}
          >
            {error ? (
              <p role="alert" style={{ color: 'var(--danger)' }}>
                {error}{' '}
                <button type="button" style={ghostBtn} onClick={() => void load()}>
                  {t('characters.retryCatalog', 'Retry')}
                </button>
              </p>
            ) : loading && !entries.length ? (
              <Spinner />
            ) : entries.length === 0 ? (
              <p style={{ color: 'var(--text-muted)' }}>{t('characters.noEntries')}</p>
            ) : (
              <ul
                inert={loading}
                style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}
              >
                {entries.map((entry) => {
                  const picked = chosenIds.has(entry.entry_id)
                  const warning = warningFor?.(entry)
                  const noted = entryNoteText(note, noteEntry(entry), sheet)
                  return (
                    <li key={`${entry.source}:${entry.entry_id}`}>
                      <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 10 }}>
                        <button
                          type="button"
                          aria-expanded={detail?.entry_id === entry.entry_id}
                          onClick={() =>
                            setDetail(detail?.entry_id === entry.entry_id ? null : entry)
                          }
                          style={{
                            flex: 1,
                            textAlign: 'left',
                            background: 'none',
                            border: 'none',
                            color: 'var(--text)',
                            cursor: 'pointer',
                            font: 'inherit',
                            minWidth: 0,
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>
                            {entry.name}
                            {warning && <span className="grant-warning">{warning}</span>}
                            {noted ? (
                              <span
                                className="gc-entry-note"
                                style={{
                                  marginLeft: 8,
                                  fontWeight: 400,
                                  fontSize: 12,
                                  color: 'var(--text-dim)',
                                }}
                              >
                                {noted}
                              </span>
                            ) : null}
                          </div>
                          {entry.display ? (
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {entry.display}
                            </div>
                          ) : null}
                        </button>
                        <EntryOriginMarker contentType={contentType} entry={entry.data} />
                        <button
                          onClick={() => choose(entry)}
                          disabled={picked && !multiple}
                          aria-label={
                            picked ? t('characters.alreadyAdded') : t('characters.addEntry')
                          }
                          title={picked ? t('characters.alreadyAdded') : t('characters.addEntry')}
                          style={
                            picked || warning
                              ? { ...ghostBtn, padding: '6px 10px' }
                              : { ...goldBtn, padding: '6px 10px' }
                          }
                        >
                          {picked ? <LuCheck size={14} /> : <LuPlus size={14} />}
                        </button>
                      </div>
                      {detail?.entry_id === entry.entry_id ? (
                        (schemaId === 'dnd-5e-2014' || schemaId === 'dnd-5e-2024') &&
                        contentType === 'subclass' &&
                        !entry.data?._reading ? (
                          <SubclassPreview
                            key={entry.entry_id}
                            schemaId={schemaId}
                            entry={entry}
                            typeDefinition={typeDefinition}
                          />
                        ) : (
                          <ContentEntryDetail
                            schemaId={schemaId}
                            originType={contentType}
                            entry={entry}
                            typeDefinition={typeDefinition}
                          />
                        )
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>

        {!error && pages > 1 ? (
          <footer
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              padding: '10px 20px',
              borderTop: '1px solid var(--border)',
            }}
          >
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={loading || page <= 1}
              style={ghostBtn}
            >
              {t('characters.previous')}
            </button>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {t('characters.pageOf', { page, pages })}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
              disabled={loading || page >= pages}
              style={ghostBtn}
            >
              {t('characters.next')}
            </button>
          </footer>
        ) : null}
      </div>
    </div>
  )
}
