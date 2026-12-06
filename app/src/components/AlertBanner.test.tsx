import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AlertBanner } from './AlertBanner'
import type { Alert } from '../types'

const alert: Alert = {
  id: 7, device_id: 'bindu-001', event_id: 'e1', type: 'SOS', value: null, source: 'simulated',
  state: 'open', created_at: '2026-01-01T12:00:00Z', acknowledged_at: null, acknowledged_by: null,
  sms: { status: 'pending', attempts: 0, last_error: null, sent_at: null },
}

it('renders SOS and acknowledges', async () => {
  const acked = { ...alert, state: 'acknowledged' as const }
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ alert: acked }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  const onAck = vi.fn()
  render(<AlertBanner alert={alert} onAcknowledged={onAck} />)
  expect(screen.getByText('SOS alert')).toBeInTheDocument()
  expect(screen.getByText('SIMULATED')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Acknowledge' }))
  expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/alerts/7/acknowledge')
  expect(onAck).toHaveBeenCalledWith(acked)
})

it('shows a Map link (new tab) and fix age when the alert has a location', () => {
  render(<AlertBanner alert={{ ...alert, type: 'FALL', lat: 17.385, lon: 78.4867, fix_age_s: 125 }} />)
  const link = screen.getByRole('link', { name: 'Map' })
  expect(link).toHaveAttribute('href', 'https://maps.google.com/?q=17.385000,78.486700')
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.getByText(/GPS fix 2 mins? old/)).toBeInTheDocument()
})

it('shows no Map link without a location, and labels a missed call', () => {
  render(<AlertBanner alert={{ ...alert, type: 'MISSED_CALL' }} />)
  expect(screen.getByText('Missed call from the watch')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Map' })).toBeNull()
})

it('offers a Call button on critical alerts only', async () => {
  const onCall = vi.fn()
  const { rerender } = render(<AlertBanner alert={alert} onCall={onCall} />)
  await userEvent.click(screen.getByRole('button', { name: 'Call watch' }))
  expect(onCall).toHaveBeenCalledOnce()
  rerender(<AlertBanner alert={{ ...alert, type: 'STRAP_OPEN' }} onCall={onCall} />)
  expect(screen.queryByRole('button', { name: 'Call watch' })).toBeNull()
})
