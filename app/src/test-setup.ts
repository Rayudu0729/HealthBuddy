import '@testing-library/jest-dom/vitest'
import i18n, { i18nReady } from './i18n'

// Tests assert English copy regardless of the jsdom navigator language.
beforeAll(async () => {
  await i18nReady
  await i18n.changeLanguage('en')
})
