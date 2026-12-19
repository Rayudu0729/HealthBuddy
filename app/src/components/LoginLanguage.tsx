import { ChevronDown, Globe } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import i18n, { currentLanguage, NATIVE_NAME, UI_LANGUAGES, type UiLanguage } from '../i18n'

/** Compact app-language picker for the signed-out pages (each language in its own script). */
export function LoginLanguage() {
  const { t } = useTranslation()
  return (
    <label className="relative inline-flex min-h-11 items-center rounded-full border border-line bg-surface/80 shadow-xs">
      <span className="sr-only">{t('lang.label')}</span>
      <Globe className="pointer-events-none absolute left-3 size-5 text-muted" aria-hidden />
      <select
        className="min-h-11 cursor-pointer appearance-none rounded-full bg-transparent py-1 pr-10 pl-10 text-base font-semibold text-ink"
        value={currentLanguage()}
        onChange={(e) => void i18n.changeLanguage(e.target.value as UiLanguage)}
      >
        {UI_LANGUAGES.map((l) => (
          <option key={l} value={l} lang={l}>
            {NATIVE_NAME[l]}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 size-4 text-muted" aria-hidden />
    </label>
  )
}
