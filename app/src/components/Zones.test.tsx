import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { resetMapsLoader } from '../lib/maps'
import type { LocationFix, Zone } from '../types'
import { AlertBanner } from './AlertBanner'
import { parsePoint, Zones } from './Zones'

const home: Zone = { id: 1, device_id: 'w1', name: 'Home', kind: 'safe', lat: 17.385, lon: 78.4867, radius_m: 5, inside: true, checked_at: null }
const fix = { id: 7, device_id: 'w1', reason: 'track', status: 'fix', lat: 17.3851, lon: 78.4868, fix_age_s: 1, sats: 7, hdop: 1, received_at: '2026-12-19T10:00:00Z' } as LocationFix
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  resetMapsLoader()
})

it('lists zones with inside / outside, and refreshes when a new fix arrives', async () => {
  const pond: Zone = { ...home, id: 2, name: 'Pond', kind: 'unsafe', inside: null }
  const fetchMock = vi.fn().mockResolvedValueOnce(json({ zones: [home, pond] })).mockResolvedValueOnce(json({ zones: [{ ...home, inside: false }, pond] }))
  vi.stubGlobal('fetch', fetchMock)
  const { rerender } = render(<Zones deviceId="w1" fix={fix} />)
  expect(await screen.findByText('Inside')).toBeInTheDocument()
  expect(screen.getByText('No GPS yet')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Show zone map' }))
  expect(screen.getByText(/map is not available/)).toBeInTheDocument() // no key
  rerender(<Zones deviceId="w1" fix={{ ...fix, id: 8 }} />)
  expect(await screen.findByText('Outside')).toBeInTheDocument()
})

it('adds a zone at the watch position with the 5 m default, then removes it', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(json({ zones: [] })).mockResolvedValueOnce(json({ zone: home }, 201)).mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('confirm', () => true)
  render(<Zones deviceId="w1" fix={fix} />)
  await userEvent.type(screen.getByLabelText('Zone name'), 'Home')
  await userEvent.click(screen.getByRole('button', { name: /watch’s position/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Add zone' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Home' }))
  expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/devices/w1/zones')
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ name: 'Home', kind: 'safe', radius_m: 5, lat: 17.3851, lon: 78.4868 })
  expect(fetchMock.mock.calls[2]).toEqual(['/api/v1/devices/w1/zones/1', expect.objectContaining({ method: 'DELETE' })])
  expect(screen.queryByText('Home')).toBeNull()
})

it('tapping the map picks the centre and draws the circle', async () => {
  vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ zones: [] })))
  let tap: (e: unknown) => void = () => {}
  const circles: Record<string, unknown>[] = []
  class M { addListener(_: string, fn: typeof tap) { tap = fn } setCenter() {} setZoom() {} }
  class Drawn { setMap() {} }
  class Circle extends Drawn { constructor(o: Record<string, unknown>) { super(); circles.push(o) } }
  vi.stubGlobal('google', { maps: { importLibrary: async () => ({ Map: M, Circle, Marker: Drawn, Polyline: Drawn, LatLngBounds: Drawn }) } })
  render(<Zones deviceId="w1" />)
  expect(screen.queryByRole('region')).toBeNull() // the map loads only on request
  await userEvent.click(screen.getByRole('button', { name: 'Show zone map' }))
  const { __binduMapsReady } = window as unknown as { __binduMapsReady: () => void }
  __binduMapsReady()
  const map = await screen.findByRole('region', { name: 'Map of the zones' })
  await vi.waitFor(() => expect(map).toHaveAttribute('aria-busy', 'false'))
  tap({ latLng: { lat: () => 17.5, lng: () => 78.25 } })
  expect(await screen.findByDisplayValue('17.500000, 78.250000')).toBeInTheDocument()
  await userEvent.selectOptions(within(screen.getByRole('form')).getByLabelText(/^Radius/), '10')
  expect(circles[circles.length - 1]).toMatchObject({ center: { lat: 17.5, lng: 78.25 }, radius: 10, clickable: false })
})

it('parses coordinates and rejects nonsense', () => {
  expect(parsePoint(' 17.385,78.4867 ')).toEqual({ lat: 17.385, lon: 78.4867 })
  for (const s of ['', '17', 'a, b', '91, 0', '0, 181']) expect(parsePoint(s)).toBeNull()
})

it('zone alert names the zone', () => {
  render(<AlertBanner alert={{ id: 1, device_id: 'w1', event_id: 'e', type: 'ZONE_LEFT', value: null, source: 'device', state: 'open', created_at: '2026-12-19T10:00:00Z', acknowledged_at: null, acknowledged_by: null, zone: 'Home', sms: { status: 'none', attempts: 0, last_error: null, sent_at: null } }} />)
  expect(screen.getByRole('alert')).toHaveTextContent('Left safe zone: Home')
})
