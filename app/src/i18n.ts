import i18n, { type BackendModule, type ResourceKey } from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'

/**
 * Dashboard UI language (separate from the per-watch voice language).
 * English is bundled; the other locales are separate chunks loaded on demand.
 * Choice is saved in localStorage ('bindu.lang'); first visit follows the browser /
 * Capacitor webview language, falling back to English.
 */
export const UI_LANGUAGES = ['en', 'hi', 'te', 'mr', 'ta', 'kn'] as const
export type UiLanguage = (typeof UI_LANGUAGES)[number]

/** Each language in its own script, for the switcher. */
export const NATIVE_NAME: Record<UiLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी',
  te: 'తెలుగు',
  mr: 'मराठी',
  ta: 'தமிழ்',
  kn: 'ಕನ್ನಡ',
}

export const LANG_STORAGE_KEY = 'bindu.lang'

const loaders = import.meta.glob<ResourceKey>(['./locales/*.json', '!./locales/en.json'], { import: 'default' })

const lazyLocales: BackendModule = {
  type: 'backend',
  callbackApi: false,
  init() {},
  read(lng: string) {
    const load = loaders[`./locales/${lng}.json`]
    return (load ? load() : Promise.resolve({})) as unknown as void
  },
}

export const i18nReady = i18n
  .use(lazyLocales)
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en } },
    partialBundledLanguages: true,
    supportedLngs: [...UI_LANGUAGES],
    nonExplicitSupportedLngs: true,
    load: 'languageOnly',
    fallbackLng: 'en',
    interpolation: { escapeValue: false }, // React escapes
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: LANG_STORAGE_KEY,
      caches: ['localStorage'],
      convertDetectedLanguage: (l: string) => l.split('-')[0],
    },
    react: { useSuspense: false },
  })
  .catch((e) => console.warn('[i18n] init failed', e))

function syncHtmlLang() {
  if (typeof document !== 'undefined') document.documentElement.lang = currentLanguage()
}
i18n.on('languageChanged', syncHtmlLang)
void i18nReady.then(syncHtmlLang)

export function currentLanguage(): UiLanguage {
  const l = (i18n.resolvedLanguage ?? i18n.language ?? 'en').split('-')[0]
  return (UI_LANGUAGES as readonly string[]).includes(l) ? (l as UiLanguage) : 'en'
}

/** Intl locale for the current UI language; Western digits everywhere so readings look the same in every script. */
export function intlLocale(lng: string = currentLanguage()): string {
  return `${lng}-IN-u-nu-latn`
}

export default i18n
