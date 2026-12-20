import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuTag, LuCoins, LuCheck, LuEllipsis, LuPencil, LuTrash2 } from 'react-icons/lu'
import type { ContentRefValue } from './ContentBrowser'
import type { ContentTypeDefinition } from './ContentEntryDetail'
import FieldRenderer, { type FieldDefinition } from './FieldRenderer'
import { ghostBtn, iconBtn } from './characterStyles'

const presets: Record<string, Record<string, string>> = {
  magic_item: {
    item_type: '奇物 魔法道具 药水 药剂 卷轴 戒指 魔杖 法杖 权杖 武器 护甲 盾牌 弹药 宝石',
    rarity: '普通 非普通 稀有 极稀有 传奇 神器 不定 未知',
  },
  spell: {
    school: '防护 咒法 预言 惑控 灵能 塑能 幻术 死灵 变化',
    casting_time: '1动作 1附赠动作 1反应 1分钟 10分钟 1小时',
    range: '自身 触及 30尺 60尺 90尺 120尺 150尺',
    duration: '立即 1轮 1分钟 10分钟 1小时 8小时 24小时',
  },
  item: {
    category: '冒险装备 工具 武器 护甲 盾牌 弹药 坐骑 载具 食物 其他',
    weapon_type: '简易近战 简易远程 军用近战 军用远程',
  },
  feat: { category: '通用 起源 战斗风格 史诗恩惠' },
  subclass: {
    class: '野蛮人 吟游诗人 牧师 德鲁伊 战士 武僧 圣武士 游侠 游荡者 术士 邪术师 法师 奇械师',
  },
  feature: { origin: '职业 子职业' },
  race: { size: '微型 小型 中型 大型 巨型 超巨型' },
  species: { size: '微型 小型 中型 大型 巨型 超巨型' },
  class: { primary_ability: '力量 敏捷 体质 智力 感知 魅力' },
}
const first: Record<string, string> = {
  magic_item: 'item_type rarity attunement',
  item: 'category cost weight',
  spell: 'level school casting_time range duration components concentration ritual classes',
  feature: 'class level origin',
  trait: 'race species',
  feat: 'category prerequisite',
  class: 'hit_die primary_ability saving_throws subclass_level spellcasting caster_type prepares',
  subclass: 'class level hp_per_level spellcasting caster_type',
  race: 'size speed languages',
  species: 'size speed languages',
  subrace: 'race speed hp_per_level languages',
  background: 'feature languages tool_proficiencies skill_proficiencies equipment',
}
export function customType(type: ContentTypeDefinition, kind?: string) {
  const fields = Object.fromEntries(
    Object.entries(type.fields || {}).filter(
      ([key]) =>
        key !== 'source_book' &&
        !(
          kind &&
          first[kind] &&
          /^(progression_\d+|grants_(\d+|all)|feature_ids?|trait_ids)$/.test(key)
        )
    )
  )
  return { ...type, fields }
}
export function withoutSource(value: ContentRefValue) {
  const copy = { ...value }
  delete copy.source_book
  if (typeof copy.description === 'string')
    copy.description = copy.description
      .split(/\r?\n/)
      .filter((line) => !/^(出处|翻译)　/.test(line))
      .join('\n')
  return copy
}

export function EntryActions({
  source,
  edit,
  remove,
  mark,
}: {
  source?: () => void
  mark?: (action: 'sold' | 'used') => void
  edit?: () => void
  remove?: () => void
}) {
  const { t, i18n } = useTranslation()
  const [show, setShow] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const title = i18n.language?.startsWith('zh') ? '更多操作' : 'More actions'
  return (
    <div
      style={{ position: 'relative' }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setShow(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setShow(false)
          button.current?.focus()
        }
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={title}
        title={title}
        aria-expanded={show}
        style={{ ...iconBtn, minWidth: 30, minHeight: 30 }}
        onClick={() => setShow(!show)}
      >
        <LuEllipsis size={18} />
      </button>
      {show && (
        <div
          style={{
            position: 'absolute',
            right: 0,
            top: '100%',
            zIndex: 30,
            display: 'grid',
            background: 'var(--bg-panel)',
            padding: 4,
            border: '1px solid var(--border)',
            borderRadius: 8,
            boxShadow: '0 4px 16px #0006',
            minWidth: 96,
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {edit && (
            <button
              type="button"
              style={ghostBtn}
              onClick={() => {
                setShow(false)
                edit()
              }}
            >
              <LuPencil size={14} />
              {t('common.edit')}
            </button>
          )}
          {source && (
            <button
              type="button"
              style={ghostBtn}
              onClick={() => {
                setShow(false)
                button.current?.focus()
                source()
              }}
            >
              <LuTag size={14} />
              {t('spellList.source')}
            </button>
          )}
          {mark && (
            <>
              <button
                type="button"
                style={{ ...ghostBtn, whiteSpace: 'nowrap' }}
                title="仅记录卖出，钱币需单独调整"
                onClick={() => {
                  setShow(false)
                  mark('sold')
                }}
              >
                <LuCoins size={14} />
                标记卖出
              </button>
              <button
                type="button"
                style={{ ...ghostBtn, whiteSpace: 'nowrap' }}
                onClick={() => {
                  setShow(false)
                  mark('used')
                }}
              >
                <LuCheck size={14} />
                标记使用
              </button>
            </>
          )}
          {remove && (
            <button
              type="button"
              style={{ ...ghostBtn, color: 'var(--danger, #da8072)' }}
              onClick={() => {
                setShow(false)
                remove()
              }}
            >
              <LuTrash2 size={14} />
              {t('common.delete')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function CustomField({
  field,
  kind,
  name,
  value,
  change,
}: {
  field: FieldDefinition
  kind: string
  name: string
  value: unknown
  change: (v: unknown) => void
}) {
  const { i18n, t } = useTranslation()
  const zh = i18n.language?.startsWith('zh')
  const [manual, setManual] = useState(false)
  const options =
    zh && field.type === 'text'
      ? (name === 'class' ? presets.subclass.class : presets[kind]?.[name])?.split(' ')
      : undefined
  const definition = { ...field }
  if (zh && name === 'name' && field.label === '姓名') definition.label = '名称'
  if (kind === 'spell' && name === 'level' && field.type === 'number' && zh) {
    definition.type = 'select'
    definition.label = '环阶'
    definition.options = Array.from({ length: 10 }, (_, n) => ({
      value: n,
      label: n ? n + '环' : '戏法',
    }))
  }
  if (options && !manual) {
    definition.type = 'select'
    definition.options = [
      ...new Set([...options, ...(value ? [String(value)] : [])]),
      { value: '__custom__', label: '其他…' },
    ]
  }
  return (
    <div
      style={{
        minWidth: 0,
        gridColumn:
          field.type === 'textarea' || field.type === 'multiselect' ? '1 / -1' : undefined,
      }}
    >
      <FieldRenderer
        name={name}
        definition={definition}
        value={value}
        onChange={(v) => {
          if (options && v === '__custom__') {
            setManual(true)
            return
          }
          change(
            field.type === 'number' && definition.type === 'select' && v !== '' ? Number(v) : v
          )
        }}
      />
      {manual && (
        <button type="button" style={ghostBtn} onClick={() => setManual(false)}>
          {zh ? '返回选项' : t('common.back')}
        </button>
      )}
    </div>
  )
}

export function CustomEditor({
  type,
  kind = '',
  value,
  change,
  done,
  cancel,
  children,
  createsCopy = true,
}: {
  type: ContentTypeDefinition
  kind?: string
  value: ContentRefValue
  change: (key: string, v: unknown) => void
  done: () => void
  children?: React.ReactNode
  createsCopy?: boolean
  cancel?: () => void
}) {
  const { t, i18n } = useTranslation()
  const fields: Record<string, FieldDefinition> = {
    name: { type: 'text', label: t('characters.name') },
    ...customType(type, kind).fields,
  }
  if (kind === 'item') {
    const category = String(value.category || '')
    const armor = ['armor_class', 'strength', 'stealth']
    const weapon = ['weapon_type', 'damage', 'properties']
    const hidden =
      category === '武器'
        ? armor
        : ['护甲', '盾牌'].includes(category)
          ? weapon
          : presets.item.category.split(' ').includes(category)
            ? [...armor, ...weapon]
            : []
    for (const key of hidden) if (value[key] == null || value[key] === '') delete fields[key]
  }
  const order = ['name', ...(first[kind] || '').split(' ')]
  const rank = (k: string) =>
    k === 'description' ? 999 : order.includes(k) ? order.indexOf(k) : 100
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,150px),1fr))',
        gap: 10,
        background: 'var(--bg-deep)',
        borderRadius: 8,
        padding: 12,
        margin: '6px 0',
      }}
    >
      {Object.keys(fields)
        .sort((a, b) => rank(a) - rank(b))
        .map((key) => (
          <CustomField
            key={key}
            field={fields[key]}
            kind={kind}
            name={key}
            value={value[key]}
            change={(v) => change(key, v)}
          />
        ))}
      {children}
      {cancel && createsCopy && (
        <div style={{ gridColumn: '1 / -1', color: 'var(--text-dim)', fontSize: 12 }}>
          {i18n.language?.startsWith('zh')
            ? '保存后将替换为当前角色的自定义副本，原目录不变。'
            : 'Saving replaces this entry with a custom copy for this character only.'}
        </div>
      )}
      <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'end', gap: 8 }}>
        {cancel && (
          <button type="button" style={ghostBtn} onClick={cancel}>
            {t('common.cancel')}
          </button>
        )}
        <button type="button" style={ghostBtn} onClick={done}>
          {t(cancel ? 'common.save' : 'common.done')}
        </button>
      </div>
    </div>
  )
}
