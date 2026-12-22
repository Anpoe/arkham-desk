import legacyGroups from './legacyItemGroups.json'
import { weaponRules, explanations } from './weaponRules'
import { useTranslation } from 'react-i18next'
import DetailText from './DetailText'
import FieldRenderer from './FieldRenderer'
import type { FieldDefinition } from './FieldRenderer'

/** A content type as a schema declares it: its fields and how an entry reads. */
export interface ContentTypeDefinition {
  label?: string
  label_plural?: string
  identity_field?: string
  compact_display?: string
  filter_depends?: Record<string, string>
  fields?: Record<string, FieldDefinition>
  [key: string]: unknown
}

/** A content_ref/content_list field's definition - the keys those fields read. */
export interface ContentFieldDefinition extends FieldDefinition {
  group_features?: boolean
  catalog_filters?: Record<string, string>
  catalog_label?: string
  allow_freeform?: boolean
  per_entry_fields?: Record<string, FieldDefinition>
  // Values worked out for each row, read as `row.<name>`: name -> formula.
  row_computed?: Record<string, string | { formula: string }>
  display_columns?: (string | { key: string; label?: string })[]
}

export interface ContentEntryDetailProps {
  // A catalog entry, or anything carrying an entry's values under `data`.
  entry: { data?: Record<string, unknown> }
  typeDefinition: ContentTypeDefinition
  // Leave out fields the entry has no value for. A compendium entry is read,
  // not filled in, and a stat block's dozen empty resistances are noise.
  hideEmpty?: boolean
  schemaId?: string
  originType?: string
  concentrating?: boolean
  spellSource?: string
  shownKeys?: string[]
}

const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

export default function ContentEntryDetail({
  entry,
  typeDefinition,
  hideEmpty = true,
  schemaId,
  originType,
  concentrating,
  spellSource,
  shownKeys = [],
}: ContentEntryDetailProps) {
  const { t } = useTranslation()
  const fields = typeDefinition.fields || {}
  const identity = typeDefinition.identity_field || 'name'

  const raw = entry.data || {}
  const weapon =
    (schemaId === 'dnd-5e-2014' || schemaId === 'dnd-5e-2024') &&
    originType === 'item' &&
    raw.damage &&
    !raw._inline
      ? weaponRules(String(raw.name), raw._item_rules)
      : undefined
  const data: Record<string, unknown> = weapon
    ? {
        ...raw,
        weapon_type: weapon.category,
        damage: /^\d+(d\d+)?$/i.test(String(raw.damage))
          ? raw.damage + ' ' + weapon.type
          : raw.damage,
      }
    : raw
  const properties =
    weapon &&
    (!raw.properties || raw._item_rules) &&
    !String(raw.properties || '').match(/弹容|特殊|RLD|Special/)
      ? weapon.properties
      : []
  const hints =
    schemaId === 'dnd-5e-2024'
      ? ({
          ...explanations,
          重型: '近战要求力量至少 13，远程要求敏捷至少 13，否则攻击具有劣势。',
          轻型: '以轻型武器执行攻击动作后，可用附赠动作以另一把轻型武器额外攻击。',
        } as Record<string, string>)
      : explanations

  const description =
    fields.description && typeof data.description === 'string' ? data.description : ''
  const notes: string[] = []
  const prose = description
    .split(/\r?\n/)
    .filter((line) => {
      if (!/^(出处|翻译)　/.test(line)) return true
      notes.push(line)
      return false
    })
    .join('\n')
    .trim()
  const local = (schemaId === 'dnd-5e-2014' || schemaId === 'dnd-5e-2024') && !data._inline
  const extra =
    local && data._reading && typeof data._reading === 'object'
      ? (data._reading as Record<string, unknown>)
      : {}
  const read = (key: string) => (typeof extra[key] === 'string' ? String(extra[key]) : '')
  const intro = read('intro')
  const groupKey = Array.isArray(data._tags) ? String(data._tags[0]) + '|' + String(data.name) : ''
  const members =
    !prose && !intro && notes.length && Object.hasOwn(legacyGroups, groupKey)
      ? legacyGroups[groupKey as keyof typeof legacyGroups]
      : ''
  const [main, ...growth] = local ? (prose || members).split(/^等级特性\s*$/m) : [prose]
  const levels = growth.join('\n').trim()
  const traits = local && !!data.trait_ids && main.trim() && intro ? main.trim() : ''
  const body = [traits ? '' : main.trim(), read('facts'), read('missing')]
    .filter(Boolean)
    .join('\n')
  const related = read('related')
  const book =
    fields.source_book && typeof data.source_book === 'string' ? data.source_book.trim() : ''
  if (
    book &&
    !notes.some((line) => line.startsWith('出处') && line.includes(book.split(' · 旧版兼容')[0]))
  )
    notes.unshift(book)

  const visible = Object.entries(fields).filter(([key, field]) => {
    const value = data[key]
    if (
      (key === 'properties' && properties.length > 0) ||
      key === identity ||
      (local &&
        (/^(feature_ids?|trait_ids|progression_\d+|grants_\d+|grants_all)$/.test(key) ||
          (key === 'feature_names' && levels) ||
          (key === 'traits' && main.trim()))) ||
      (originType === 'feature' && key === 'level' && typeof value === 'number' && value > 0) ||
      (originType === 'trait' &&
        key === (data.race ? 'race' : 'species') &&
        typeof value === 'string') ||
      (key === 'description' && description) ||
      (key === 'source_book' && book)
    )
      return false
    if (
      hideEmpty &&
      (isEmpty(value) ||
        (typeof value === 'string' && !value.trim()) ||
        (field.type === 'checkbox' && value === false))
    )
      return false
    return !shownKeys.includes(key)
  })
  if (spellSource) {
    const position = visible.findIndex(([key]) => key === 'components')
    visible.splice(position < 0 ? visible.length : position + 1, 0, [
      '_learnedFrom',
      { type: 'text', label: t('spellList.source') },
    ])
  }
  if (
    !visible.length &&
    !intro &&
    !body &&
    !notes.length &&
    !levels &&
    !related &&
    !read('category')
  )
    return data._inline ? (
      <div style={{ color: 'var(--text-muted)', fontSize: 12, padding: 8 }}>
        {fields.description?.label === '描述' ? '暂无描述' : '—'}
      </div>
    ) : null
  return (
    <div
      style={{
        margin: '2px 0 10px',
        padding: '10px 14px',
        background: 'var(--bg-deep)',
        borderLeft: '2px solid var(--gold)',
        borderRadius: '0 6px 6px 0',
        display: 'grid',
        gridTemplateColumns: 'minmax(0,1fr)',
        gap: 10,
        overflowWrap: 'anywhere',
      }}
    >
      {intro && (
        <div style={{ maxWidth: '52em', fontSize: 14, lineHeight: 1.75, whiteSpace: 'pre-wrap' }}>
          <DetailText
            schemaId={schemaId}
            source={data}
            body={intro}
            ownName={String(data[identity] || '')}
          />
        </div>
      )}
      {read('category') && !data.category && (
        <div style={{ fontSize: 13, color: 'var(--text-dim)' }}>{read('category')}</div>
      )}
      {visible.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', alignItems: 'baseline' }}>
          {visible.map(([key, field]) => {
            const value = key === '_learnedFrom' ? spellSource : data[key]
            if (data._inline && field.type === 'textarea' && typeof value === 'string')
              return (
                <div key={key} style={{ width: '100%', whiteSpace: 'pre-wrap' }}>
                  <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>{field.label || key}</div>
                  <DetailText
                    source={data}
                    body={value}
                    schemaId={schemaId}
                    ownName={String(data[identity] || '')}
                  />
                </div>
              )
            const label = field.label || key
            if (key === 'concentration' && value === true && originType === 'spell')
              return (
                <span
                  key={key}
                  className="spell-focus-tag"
                  data-active={!!concentrating}
                  title={t('spellList.requiresFocus')}
                >
                  {t(concentrating ? 'spellList.focusing' : 'spellList.focus')}
                </span>
              )
            if (field.type === 'checkbox' && value === true)
              return (
                <strong key={key} style={{ color: 'var(--gold)' }}>
                  {label}
                </strong>
              )
            if (
              (field.type === 'text' || field.type === 'number') &&
              (typeof value === 'string' || typeof value === 'number')
            )
              return (
                <span key={key} style={{ fontSize: 13, color: 'var(--text)' }}>
                  <span style={{ fontSize: 11, color: 'var(--text-dim)', marginRight: 6 }}>
                    {label}
                  </span>
                  <span>{value}</span>
                </span>
              )
            return (
              <div
                key={key}
                style={{
                  maxWidth: '100%',
                  ...(field.type === 'textarea' ? { width: '100%', whiteSpace: 'pre-wrap' } : {}),
                }}
              >
                <FieldRenderer name={key} definition={field} value={value} readOnly />
              </div>
            )
          })}
        </div>
      )}
      {properties.length > 0 && (
        <div className="gear-properties">
          <span>属性</span>
          {properties.map((key) => (
            <details key={key}>
              <summary title={hints[key]}>
                {key}
                {key === '两用'
                  ? '（' + weapon?.alternate + '）'
                  : key === '投掷' || key === '弹药'
                    ? '（' + weapon?.range + ' 尺）'
                    : ''}
              </summary>
              <div>{hints[key]}</div>
            </details>
          ))}
        </div>
      )}

      {body && (
        <div
          style={{
            maxWidth: '52em',
            fontSize: 14,
            lineHeight: 1.75,
            color: 'var(--text)',
            whiteSpace: 'pre-wrap',
          }}
        >
          <DetailText
            source={data}
            body={body}
            schemaId={schemaId}
            ownName={String(data[identity] || '')}
          />
        </div>
      )}
      {(
        [
          ['等级特性', levels],
          ['种族特质', traits],
          ['关联条目', related],
        ] as const
      ).map(([title, text]) =>
        text ? (
          <details key={title} style={{ fontSize: 13, lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
            <summary style={{ cursor: 'pointer', color: 'var(--text-dim)' }}>{title}</summary>
            <DetailText
              schemaId={schemaId}
              body={text}
              ownName={String(data[identity] || '')}
              source={levels && data.class ? { ...data, subclass: data[identity] } : data}
            />
          </details>
        ) : null
      )}
      {notes.length > 0 && (
        <details style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.65 }}>
          <summary style={{ cursor: 'pointer', width: 'fit-content' }}>
            {notes.some((line) => line.startsWith('出处'))
              ? '出处'
              : fields.source_book?.label || '出处'}
          </summary>
          {notes.map((note, i) => (
            <div key={i}>{note}</div>
          ))}
        </details>
      )}
    </div>
  )
}
