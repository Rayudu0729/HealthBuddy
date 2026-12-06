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
