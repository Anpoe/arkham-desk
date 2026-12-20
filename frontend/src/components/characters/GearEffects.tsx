import { useState } from 'react'
import { LuBookOpen, LuPencil, LuPlus } from 'react-icons/lu'
import CharacterDialog from './CharacterDialog'
import DetailText from './DetailText'
import { gearKind, grantDetail, summonKeys } from './gearSpells'
import { baseDice, weaponBases, weaponRules } from './weaponRules'
import { fieldInput, ghostBtn, goldBtn } from './characterStyles'
import './gearEffects.css'

type Row = Record<string, unknown>
const value = (v: unknown) => String(v ?? '')
const labels: Record<string, string> = {
  extra_hit: '武器命中',
  extra_damage: '武器伤害',
  extra_spell: '法术攻击',
  extra_dc: '法术 DC',
  extra_ac: '护甲加值',
  weapon_dice: '伤害骰',
}
export default function GearEffects({
  item,
  per,
  save,
  schemaId,
}: {
  item: Row
  per: Row
  save?: (patch: Row) => void
  schemaId?: string
}) {
  const [draft, setDraft] = useState<Row>()
  const kind = gearKind({ ...item, ...per })
  if (!kind) return null
  const weapon = kind === 'weapon'
  const base = value(per.weapon_base)
  const spell = value(per.item_spell)
  const options = weapon
    ? ['extra_hit', 'extra_damage', 'weapon_dice', 'extra_spell', 'extra_dc']
    : ['extra_ac', 'extra_spell', 'extra_dc']
  const set = (key: string, v: unknown) => setDraft({ ...draft, [key]: v })
  function input(key: string, title: string, multi = false) {
    const props = {
      style: fieldInput,
      value: value(draft?.[key]),
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        set(key, e.target.value),
      required: ['item_spell', 'item_spell_creature'].includes(key),
    }
    return (
      <label>
        {title}
        {multi ? (
          <textarea {...props} rows={3} />
        ) : (
          <input
            {...props}
            inputMode={key === 'item_spell_hp' ? 'numeric' : undefined}
            pattern={key === 'item_spell_hp' ? '[0-9]+' : props.required ? '.*\\S.*' : undefined}
          />
        )}
      </label>
    )
  }
  function check(key: string, title: string) {
    return (
      <label className="grant-check">
        <input
          type="checkbox"
          checked={!!draft?.[key]}
          onChange={(e) => set(key, e.target.checked)}
        />
        {title}
      </label>
    )
  }
  return (
    <>
      {save && (
        <div className="gear-effects">
          {weapon && (
            <label title="按原型计算熟练、武器属性和伤害类型">
              基础武器
              <select
                style={fieldInput}
                disabled={!save}
                value={base}
                onChange={(e) => save?.({ weapon_base: e.target.value })}
              >
                <option value="">
                  {weaponRules(value(item.name), item._item_rules) ? '自动识别' : '选择原型'}
                </option>
                {base && !weaponBases.includes(base) && <option>{base}</option>}
                {weaponBases.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
          )}
          {options.map((key) => (
            <label key={key}>
              {labels[key]}
              <input
                style={fieldInput}
                disabled={!save}
                type={key === 'weapon_dice' ? 'text' : 'number'}
                placeholder={
                  key === 'weapon_dice'
                    ? value(item.damage || baseDice(base || value(item.name)) || '1d8')
                    : '0'
                }
                value={value(per[key])}
                onChange={(e) =>
                  save?.({
                    [key]:
                      key === 'weapon_dice' || !e.target.value
                        ? e.target.value
                        : Number(e.target.value),
                  })
                }
              />
            </label>
          ))}

          <button
            type="button"
            style={ghostBtn}
            onClick={() =>
              setDraft(
                Object.fromEntries(
                  Object.entries(per).filter(([key]) => key.startsWith('item_spell'))
                )
              )
            }
          >
            {spell ? <LuPencil /> : <LuPlus />}
            {spell ? '编辑法术' : '授予法术'}
          </button>
        </div>
      )}
      {spell && (
        <div className="grant-detail">
          <strong>
            <LuBookOpen /> {spell}
          </strong>
          <span>
            {[
              Number(per.item_spell_level) ? per.item_spell_level + '环' : '戏法',
              per.item_spell_time,
              per.item_spell_range,
              per.item_spell_duration,
              per.item_spell_focus && '专注',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <DetailText body={grantDetail(per)} ownName={spell} schemaId={schemaId} />
        </div>
      )}
      {draft && save && (
        <CharacterDialog
          title={'授予法术 · ' + value(item.name)}
          maxWidth={490}
          onClose={() => setDraft(undefined)}
        >
          {(close) => (
            <form
              className="grant-editor"
              onSubmit={(e) => {
                e.preventDefault()
                save({
                  ...draft,
                  item_spell: value(draft.item_spell).trim(),
                  item_spell_level: Number(draft.item_spell_level || 0),
                  item_spell_active:
                    !!draft.item_spell_focus &&
                    !!draft.item_spell_active &&
                    draft.item_spell === spell,
                  item_spell_creature: draft.item_spell_summon ? draft.item_spell_creature : '',
                  ...(!draft.item_spell_summon &&
                    Object.fromEntries(summonKeys.map((k) => [k, '']))),
                })
                close()
              }}
            >
              <div className="grant-fields">
                {input('item_spell', '法术名称')}
                <label>
                  环阶
                  <select
                    style={fieldInput}
                    value={Number(draft.item_spell_level || 0)}
                    onChange={(e) => set('item_spell_level', Number(e.target.value))}
                  >
                    {Array.from({ length: 10 }, (_, i) => (
                      <option key={i} value={i}>
                        {i ? i + '环' : '戏法'}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grant-fields">
                {input('item_spell_time', '施法时间')}
                {input('item_spell_range', '距离')}
                {input('item_spell_duration', '持续时间')}
              </div>
              {input('item_spell_description', '法术描述', true)}
              <div className="grant-fields">
                {check('item_spell_focus', '需要专注')}
                {check('item_spell_summon', '召唤法术')}
              </div>
              <div
                className="grant-fold"
                data-open={!!draft.item_spell_summon}
                inert={!draft.item_spell_summon}
              >
                <fieldset disabled={!draft.item_spell_summon}>
                  {input('item_spell_creature', '召唤物名称')}
                  <div className="grant-fields">
                    {input('item_spell_hp', '生命值上限')}
                    {input('item_spell_ac', '护甲等级')}
                    {input('item_spell_speed', '速度')}
                  </div>
                  <div className="grant-fields">
                    {input('item_spell_hit', '攻击加值')}
                    {input('item_spell_damage', '伤害与类型')}
                  </div>
                  {input('item_spell_stats', '特性与动作', true)}
                </fieldset>
              </div>
              <div className="grant-actions">
                {spell && (
                  <button
                    type="button"
                    style={ghostBtn}
                    onClick={() => {
                      if (window.confirm('从此物品移除授予的法术和召唤物信息？')) {
                        save(
                          Object.fromEntries(
                            Object.keys(per)
                              .filter((k) => k.startsWith('item_spell'))
                              .map((k) => [k, undefined])
                          )
                        )
                        close()
                      }
                    }}
                  >
                    移除
                  </button>
                )}
                <button type="button" style={ghostBtn} onClick={close}>
                  取消
                </button>
                <button type="submit" style={goldBtn}>
                  保存
                </button>
              </div>
            </form>
          )}
        </CharacterDialog>
      )}
    </>
  )
}
