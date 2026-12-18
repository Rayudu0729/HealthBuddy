import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HistoryFilter } from './HistoryFilter'
import { currentWorn, LastEvent, WornPill } from './WearStatus'

it('filters history by type and date via the API, and clears back to the live timeline', async () => {
  const events = [{ id: 1, device_id: 'w1', type: 'SOS' }]
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ events })))
  vi.stubGlobal('fetch', fetchMock)
  const onResult = vi.fn()
  render(<HistoryFilter deviceId="w1" onResult={onResult} />)

  await userEvent.selectOptions(screen.getByLabelText('Event type'), 'SOS')
  await userEvent.type(screen.getByLabelText('From'), '2026-12-18')
  await userEvent.click(screen.getByRole('button', { name: 'Filter' }))
  const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://x')
  expect(url.pathname).toBe('/api/v1/devices/w1/events')
  expect(url.searchParams.get('type')).toBe('SOS')
  expect(url.searchParams.get('limit')).toBe('200')
  expect(Date.parse(url.searchParams.get('from')!)).toBe(new Date('2026-12-18T00:00:00').getTime())
  expect(url.searchParams.has('to')).toBe(false)
  expect(onResult).toHaveBeenLastCalledWith(events)

  await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(onResult).toHaveBeenLastCalledWith(null)
})

it('does not show an old worn state once the watch is offline', () => {
  const now = Date.parse('2026-12-18T10:30:00Z')
  expect(currentWorn({ worn: true, last_seen: '2026-12-18T10:29:30Z' }, now)).toBe(true)
  expect(currentWorn({ worn: true, last_seen: '2026-12-18T10:00:00Z' }, now)).toBeNull()
})

it('shows worn / not worn / unknown and the last event', () => {
  const { rerender } = render(<WornPill worn={true} />)
  expect(screen.getByText('Worn')).toBeInTheDocument()
  rerender(<WornPill worn={false} />)
  expect(screen.getByText('Not worn')).toBeInTheDocument()
  rerender(<WornPill worn={null} />)
  expect(screen.getByText('Worn: unknown')).toBeInTheDocument()

  const now = Date.parse('2026-12-18T10:05:00Z')
  rerender(<LastEvent event={{ type: 'STRAP_OPEN', at: '2026-12-18T10:00:00Z' }} now={now} />)
  expect(screen.getByText(/Last event: Strap opened/)).toBeInTheDocument()
  rerender(<LastEvent event={null} now={now} />)
  expect(screen.getByText('No events yet')).toBeInTheDocument()
})
