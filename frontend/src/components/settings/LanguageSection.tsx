import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { LuCircleCheck } from 'react-icons/lu'
import i18n, { AVAILABLE_LANGUAGES } from '../../i18n'
import SavedAnnouncement from './SavedAnnouncement'

export default function LanguageSection() {
  const { t } = useTranslation()
  // Start from the language actually in use: with nothing saved it was detected
  // from the browser, and showing English then made picking English a no-op.
  const [lang, setLang] = useState(
    localStorage.getItem('grimoire:language') || i18n.language || 'en-US'
  )
  const [saved, setSaved] = useState(false)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(flashTimer.current), [])

  const flash = () => {
    setSaved(true)
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setSaved(false), 2000)
  }
  const handleLang = (e: ChangeEvent<HTMLSelectElement>) => {
    const v = e.target.value
    setLang(v)
    localStorage.setItem('grimoire:language', v)
    void i18n.changeLanguage(v)
    flash()
  }

  return (
    <div>
      <h3
        style={{
          fontSize: 15,
          fontWeight: 600,
          marginBottom: 6,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <label htmlFor="language-select">{t('userSettings.language.title')}</label>
        {saved && <LuCircleCheck size={16} style={{ color: 'var(--green)' }} />}
      </h3>
      <SavedAnnouncement saved={saved} />
      <select
        id="language-select"
        aria-label={t('userSettings.language.title')}
        value={lang}
        onChange={handleLang}
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-control)',
          borderRadius: 6,
          color: 'var(--text)',
          fontSize: 14,
          padding: '9px 12px',
          cursor: 'pointer',
          width: 'min(100%, 20rem)',
        }}
      >
        {AVAILABLE_LANGUAGES.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </div>
  )
}
