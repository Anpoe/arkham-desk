import { LuPlus, LuMinus } from 'react-icons/lu'
import { useTranslation } from 'react-i18next'
export default function ItemQuantity({
  value,
  onChange,
  max = 999999,
  label,
  placeholder,
}: {
  value: string
  onChange: (n: string) => void
  max?: number
  label?: string
  placeholder?: string
}) {
  const { t } = useTranslation()
  const number = Number(value)
  return (
    <div className="market-qty">
      <span>{label ?? t('desk.setQty')}</span>
      <div className="event-count">
        <button
          type="button"
          aria-label={t('desk.less')}
          disabled={number <= 1}
          onClick={() => onChange(String(number - 1))}
        >
          <LuMinus />
        </button>
        <input
          inputMode="numeric"
          aria-label={label ?? t('desk.setQty')}
          placeholder={placeholder}
          required
          maxLength={String(max).length}
          value={value}
          onChange={(e) => {
            if (/^\d*$/.test(e.target.value)) onChange(e.target.value)
          }}
        />
        <button
          type="button"
          aria-label={t('desk.more')}
          disabled={number >= max}
          onClick={() => onChange(String(number + 1))}
        >
          <LuPlus />
        </button>
      </div>
    </div>
  )
}
