import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Battery } from './Battery'
import { LanguageSelect } from './LanguageSelect'
import { VitalsPanel } from './VitalsPanel'
import type { Device, Vitals } from '../types'

const device: Device = {
  id: 'bindu-001', name: 'Amma', last_seen: null, status: 'offline', open_alerts: 0,
  battery: 40, battery_at: null, language: 'en', vitals: null,
}
const now = Date.parse('2026-12-06T10:30:00Z')
const reading = (id: number, hr: number, spo2: number | null, at: string): Vitals => ({
  id, device_id: 'bindu-001', event_id: `e${id}`, hr, spo2, measured_at: at, received_at: at,
})

it('shows a low-battery warning only below 15%', () => {
  const { rerender } = render(<Battery percent={15} />)
  expect(screen.getByText(/Battery 15%/)).toBeInTheDocument()
  expect(screen.queryByText(/low battery/i)).toBeNull()
  rerender(<Battery percent={14} />)
  expect(screen.getByText(/low battery/i)).toBeInTheDocument()
  rerender(<Battery percent={null} />)
  expect(screen.getByText('Battery: unknown')).toBeInTheDocument()
})

it('renders latest vitals with age, sparklines and the uncalibrated label', () => {
  const history = [reading(2, 80, 95, '2026-12-06T10:25:00Z'), reading(1, 72, 97, '2026-12-06T10:00:00Z')]
  render(<VitalsPanel device={device} history={history} now={now} />)
  expect(screen.getByText('uncalibrated demo readings')).toBeInTheDocument()
  expect(screen.getByText('80')).toBeInTheDocument()
  expect(screen.getByText('95')).toBeInTheDocument()
  expect(screen.getByText('Measured 5 minutes ago')).toBeInTheDocument()
  expect(screen.getByRole('img', { name: 'Heart rate trend' })).toBeInTheDocument()
  expect(screen.getByText('History (2)')).toBeInTheDocument()
})

it('shows only heart rate for HR-only readings (no SpO2 tile, no 0)', () => {
  const history = [reading(3, 76, null, '2026-12-06T10:25:00Z'), reading(2, 74, null, '2026-12-06T10:10:00Z'), reading(1, 72, 97, '2026-12-06T10:00:00Z')]
  render(<VitalsPanel device={device} history={history} now={now} />)
  expect(screen.getByText('76')).toBeInTheDocument()
  expect(screen.queryByText('Blood oxygen')).toBeNull()
  expect(screen.queryByRole('img', { name: 'SpO₂ trend' })).toBeNull()
  expect(screen.queryByText('0')).toBeNull()
  expect(screen.getByRole('img', { name: 'Heart rate trend' })).toBeInTheDocument()
  expect(screen.getByText('76 bpm')).toBeInTheDocument()
  expect(screen.getByText('72 bpm, 97%')).toBeInTheDocument()
})

it('shows a placeholder when there are no readings', () => {
  render(<VitalsPanel device={device} history={[]} now={now} />)
  expect(screen.getByText('No readings yet.')).toBeInTheDocument()
})

it('saves the watch language via PATCH', async () => {
  const saved = { ...device, language: 'te' as const }
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ device: saved }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  const onSaved = vi.fn()
  render(<LanguageSelect device={device} onSaved={onSaved} />)
  await userEvent.selectOptions(screen.getByRole('combobox'), 'te')
  expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/devices/bindu-001')
  expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PATCH', body: JSON.stringify({ language: 'te' }) })
  expect(onSaved).toHaveBeenCalledWith(saved)
})
