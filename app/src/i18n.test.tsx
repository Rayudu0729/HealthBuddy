import { act, render, screen } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { afterEach, expect, it } from 'vitest'
import { Battery, BatteryGauge } from './components/Battery'
import { AnimatedNumber } from './components/ui'
import { VitalsPanel } from './components/VitalsPanel'
import i18n, { currentLanguage } from './i18n'
import { fmtPercent, timeAgo } from './lib/time'
import type { Device } from './types'

const device: Device = {
  id: 'bindu-001', name: 'Amma', last_seen: null, status: 'offline', open_alerts: 0,
  battery: 40, battery_at: null, language: 'en', vitals: null,
}

afterEach(async () => {
  await act(() => i18n.changeLanguage('en'))
})

it('switches the UI to Hindi (lazy-loaded) and back', async () => {
  const { rerender } = render(<VitalsPanel device={device} history={[]} now={0} />)
  expect(screen.getByText('No readings yet.')).toBeInTheDocument()

  await act(() => i18n.changeLanguage('hi'))
  expect(currentLanguage()).toBe('hi')
  expect(document.documentElement.lang).toBe('hi')
  rerender(<VitalsPanel device={device} history={[]} now={0} />)
  expect(screen.getByText(i18n.t('vitals.none'))).toBeInTheDocument()
  expect(i18n.t('vitals.none')).not.toBe('No readings yet.')
  expect(i18n.t('vitals.title')).toMatch(/[ऀ-ॿ]/) // Devanagari
  expect(screen.getByText(i18n.t('vitals.title'))).toBeInTheDocument()
  // Intl keeps Western digits (nu-latn) in Indian languages
  expect(fmtPercent(42)).toMatch(/42/)
  expect(timeAgo(new Date(Date.now() - 5000).toISOString(), Date.now())).toMatch(/5/)

  await act(() => i18n.changeLanguage('en'))
  expect(screen.getByText('No readings yet.')).toBeInTheDocument()
})

it('falls back to English for an unsupported language', async () => {
  await act(() => i18n.changeLanguage('fr'))
  expect(currentLanguage()).toBe('en')
  render(<Battery percent={null} />)
  expect(screen.getByText('Battery: unknown')).toBeInTheDocument()
})

it('with reduced motion, numbers update instantly and content is visible', () => {
  const { rerender } = render(
    <MotionConfig reducedMotion="always">
      <AnimatedNumber value={40} />
      <BatteryGauge percent={40} />
    </MotionConfig>,
  )
  expect(screen.getAllByText('40').length).toBeGreaterThan(0)
  rerender(
    <MotionConfig reducedMotion="always">
      <AnimatedNumber value={87} />
      <BatteryGauge percent={87} />
    </MotionConfig>,
  )
  // no tween frames: the new value is there on the same render pass
  expect(screen.getAllByText('87').length).toBe(2)
  expect(screen.queryByText('40')).toBeNull()
})

const LOCALES = import.meta.glob<Record<string, unknown>>('./locales/*.json', { eager: true, import: 'default' })
const leaves = (o: Record<string, unknown>, p = ''): [string, string][] =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? leaves(v as Record<string, unknown>, `${p}${k}.`) : [[`${p}${k}`, String(v)]]))

it('all six locales have exactly the same keys and placeholders', () => {
  const en = Object.fromEntries(leaves(LOCALES['./locales/en.json']))
  const vars = (s: string) => (s.match(/{{\s*\w+\s*}}/g) ?? []).map((v) => v.replace(/\s/g, '')).sort()
  for (const lng of ['hi', 'te', 'mr', 'ta', 'kn']) {
    const other = Object.fromEntries(leaves(LOCALES[`./locales/${lng}.json`]))
    expect(Object.keys(other).sort(), lng).toEqual(Object.keys(en).sort())
    for (const [k, v] of Object.entries(en)) expect(vars(other[k]), `${lng}:${k}`).toEqual(vars(v))
  }
})

it('account, pairing and sharing strings are translated, not English copies', () => {
  const en = Object.fromEntries(leaves(LOCALES['./locales/en.json']))
  const fresh = /^(signup|forgot|reset|pair|wearer|contacts|share|invite)\./
  for (const lng of ['hi', 'te', 'mr', 'ta', 'kn']) {
    const copies = leaves(LOCALES[`./locales/${lng}.json`]).filter(([k, v]) => fresh.test(k) && v === en[k])
    expect(copies, lng).toEqual([])
  }
})
