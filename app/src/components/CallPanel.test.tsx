import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { callUrl } from '../call'
import { AlertBanner } from './AlertBanner'
import { IncomingCallBanner } from './CallPanel'

it('shows an incoming call with accept and reject', async () => {
  const onAccept = vi.fn()
  const onReject = vi.fn()
  render(<IncomingCallBanner device={{ id: 'bindu-001', name: 'Grandma' }} onAccept={onAccept} onReject={onReject} />)
  expect(screen.getByText('Incoming call from Grandma')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Accept' }))
  await userEvent.click(screen.getByRole('button', { name: 'Reject' }))
  expect(onAccept).toHaveBeenCalledOnce()
  expect(onReject).toHaveBeenCalledOnce()
})

it('builds ws/wss call URLs', () => {
  expect(callUrl('bindu 1', { protocol: 'http:', host: 'localhost:5173' })).toBe('ws://localhost:5173/api/v1/call/ws?device=bindu%201')
  expect(callUrl('b', { protocol: 'https:', host: 'x.io' })).toBe('wss://x.io/api/v1/call/ws?device=b')
})

it('labels a strap-open alert', () => {
  render(
    <AlertBanner
      alert={{
        id: 1, device_id: 'b', event_id: 'e', type: 'STRAP_OPEN', value: null, source: 'device', state: 'open',
        created_at: '2026-01-01T12:00:00Z', acknowledged_at: null, acknowledged_by: null,
        sms: { status: 'none', attempts: 0, last_error: null, sent_at: null },
      }}
    />,
  )
  expect(screen.getByText('Watch removed (strap opened)')).toBeInTheDocument()
})
