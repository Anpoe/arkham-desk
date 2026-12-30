import { useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { LuUserRound, LuUserPlus, LuCheck, LuX, LuPencil } from 'react-icons/lu'
import { cancelBtn, submitBtn, inputStyle } from './campaignEditorShared'
import { useCrew, label, type Member } from './crew'
export default function CharacterChoice({
  title,
  value,
  onChange,
  exclude,
  optional = false,
  onlyAdd = false,
  profile,
}: {
  title: string
  value: string
  onChange: (id: string, added?: boolean) => void
  exclude?: string
  optional?: boolean
  onlyAdd?: boolean
  profile?: Member
}) {
  const { t } = useTranslation()
  const { members, register } = useCrew()
  const [adding, show] = useState(!profile && members.length === 0 && (onlyAdd || !optional))
  const trigger = useRef<HTMLButtonElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const options = members.filter((m) => m.id !== exclude)
  const shortList = options.length <= 6
  const [name, set] = useState(profile?.name ?? '')
  const [hp, life] = useState(String(profile?.hp ?? ''))
  const [ac, armor] = useState(String(profile?.ac ?? ''))
  const [memo, write] = useState(profile?.memo ?? '')
  const [error, fail] = useState(false)
  const [pending, busy] = useState(false)
  async function create() {
    if (!name.trim() || pending || !register) return
    busy(true)
    fail(false)
    try {
      const card = {
        id: profile?.id ?? 'guest:' + crypto.randomUUID(),
        name: name.trim(),
        schema_ref: 'guest',
        items: [],
        hp: hp === '' ? null : Number(hp),
        ac: ac === '' ? null : Number(ac),
        memo,
      }
      if (!(await register(card))) {
        fail(true)
        return
      }
      onChange(card.id, true)
      if (!profile) {
        set('')
        life('')
        armor('')
        write('')
      }
      requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
      show(false)
    } catch {
      fail(true)
    } finally {
      busy(false)
    }
  }
  const hideTrigger = adding && !profile && !members.length && (onlyAdd || !optional)
  const caption = profile ? t('desk.roleEdit') : t('desk.createRole')
  return (
    <div className="crew-choice" data-single={onlyAdd} data-adding={adding}>
      {!onlyAdd && shortList && (
        <div className="role-set" role="group" aria-label={title}>
          <span className="event-caption">{title}</span>
          <div>
            {options.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={value === m.id}
                onClick={() => onChange(optional && value === m.id ? '' : m.id)}
              >
                {value === m.id ? <LuCheck /> : <LuUserRound />}
                {label(m, members)}
              </button>
            ))}
            {!options.length && !adding && (
              <button type="button" onClick={() => trigger.current?.click()}>
                {t('desk.createRole')}
              </button>
            )}
          </div>
        </div>
      )}
      {!onlyAdd && !shortList && (
        <label>
          {title}
          <select
            style={inputStyle}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            required={!optional}
          >
            <option value="">{t(optional ? 'desk.unspecified' : 'desk.pickRole')}</option>
            {members
              .filter((m) => m.id !== exclude)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {label(m, members)}
                </option>
              ))}
          </select>
        </label>
      )}
      <button
        className="event-quiet"
        hidden={hideTrigger}
        ref={trigger}
        style={cancelBtn}
        type="button"
        aria-expanded={adding}
        onClick={() => {
          if (!adding) requestAnimationFrame(() => nameField.current?.focus())
          show((v) => !v)
        }}
        title={adding ? t('common.cancel') : caption}
        aria-label={adding ? t('common.cancel') : caption}
      >
        {adding ? <LuX /> : profile ? <LuPencil /> : <LuUserPlus />}
        {onlyAdd && !adding && caption}
      </button>
      {adding && (
        <div className="crew-add fade-in">
          <label>
            {t('desk.roleName')}
            <input
              style={inputStyle}
              ref={nameField}
              maxLength={80}
              value={name}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void create()
                }
              }}
            />
          </label>
          <button
            style={submitBtn}
            type="button"
            disabled={pending || !name.trim()}
            onClick={() => void create()}
          >
            <LuCheck />
            {t(profile ? 'desk.update' : 'desk.create')}
          </button>
          <details open={!!profile}>
            <summary>{t('desk.known')}</summary>
            <div className="desk-pair">
              {[
                ['HP', hp, life],
                ['AC', ac, armor],
              ].map(([k, n, apply]) => (
                <label key={String(k)}>
                  {String(k)}
                  <input
                    style={inputStyle}
                    value={String(n)}
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="—"
                    onChange={(e) => {
                      if (/^\d*$/.test(e.target.value))
                        (apply as (v: string) => void)(e.target.value)
                    }}
                  />
                </label>
              ))}
            </div>
            <label>
              {t('desk.memo')}
              <input
                style={inputStyle}
                maxLength={200}
                value={memo}
                onChange={(e) => write(e.target.value)}
              />
            </label>
          </details>
          {error && <span role="alert">{t('desk.createFailed')}</span>}
        </div>
      )}
    </div>
  )
}
