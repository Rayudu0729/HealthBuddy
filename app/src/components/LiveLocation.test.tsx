import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { loadMaps, resetMapsLoader, staticMapUrl } from '../lib/maps'
import type { LocationFix, LocationState } from '../types'
import { LiveLocation } from './LiveLocation'
import { LocationPreview } from './Location'

const now = Date.parse('2026-12-16T10:05:00Z')
const idle: LocationState = {
  device_id: 'bindu-001', locate_pending: false, locate_requested_at: null,
  tracking: false, track_interval_s: null, track_started_at: null, track_until: null,
}
const fix = (id: number, at: string, extra: Partial<LocationFix> = {}): LocationFix => ({
  id, device_id: 'bindu-001', reason: 'track', status: 'fix', lat: 17.385 + id / 1000, lon: 78.4867, fix_age_s: 3,
  sats: 7, hdop: 1.1, received_at: at, ...extra,
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  resetMapsLoader()
  document.head.querySelectorAll('script[src*="maps.googleapis.com"]').forEach((s) => s.remove())
})

describe('LiveLocation', () => {
  it('"Locate now" posts the request and reports the new state', async () => {
    const pending = { ...idle, locate_pending: true, locate_requested_at: '2026-12-16T10:05:00Z' }
    const fetchMock = vi.fn().mockResolvedValue(json({ state: pending }, 202))
    vi.stubGlobal('fetch', fetchMock)
    const onState = vi.fn()
    render(<LiveLocation deviceId="bindu-001" state={idle} fixes={[]} now={now} onState={onState} />)
    expect(screen.getByText(/No GPS fix reported yet/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Locate now' }))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/devices/bindu-001/location/locate')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' })
    expect(onState).toHaveBeenCalledWith(pending)
  })

  it('while a request is pending the button is disabled and explains the wait', () => {
    render(<LiveLocation deviceId="bindu-001" state={{ ...idle, locate_pending: true }} fixes={[]} now={now} onState={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Asking the watch…' })).toBeDisabled()
    expect(screen.getByText(/next check-in/)).toBeInTheDocument()
  })

  it('tracking: shows Live + Stop, stops with DELETE, and the latest fix with its age', async () => {
    const tracking = { ...idle, tracking: true, track_interval_s: 15, track_started_at: '2026-12-16T10:00:00Z', track_until: '2026-12-16T10:10:00Z' }
    const fetchMock = vi.fn().mockResolvedValue(json({ state: idle }))
    vi.stubGlobal('fetch', fetchMock)
    const fixes = [fix(2, '2026-12-16T10:04:30Z'), fix(1, '2026-12-16T10:04:15Z')]
    render(<LiveLocation deviceId="bindu-001" state={tracking} fixes={fixes} now={now} onState={vi.fn()} />)
    expect(screen.getByText('Live')).toBeInTheDocument()
    expect(screen.getByLabelText('Coordinates')).toHaveTextContent('17.38700, 78.48670')
    expect(screen.getByText(/Received 30 seconds ago/)).toBeInTheDocument()
    // no API key: no embedded map, plain link instead
    expect(screen.queryByRole('region', { name: 'Map of the watch location' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Map' })).toHaveAttribute('href', 'https://maps.google.com/?q=17.387000,78.486700')
    await userEvent.click(screen.getByRole('button', { name: 'Stop tracking' }))
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'DELETE' })
  })

  it('an expired session shows Start tracking again', () => {
    const over = { ...idle, tracking: true, track_interval_s: 15, track_started_at: '2026-12-16T09:50:00Z', track_until: '2026-12-16T10:00:00Z' }
    render(<LiveLocation deviceId="bindu-001" state={over} fixes={[]} now={now} onState={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Start tracking' })).toBeInTheDocument()
    expect(screen.queryByText('Live')).toBeNull()
  })

  it('shows "unavailable" when the watch answered without a fix', () => {
    const noFix = fix(3, '2026-12-16T10:04:50Z', { status: 'no_fix', lat: null, lon: null, fix_age_s: null })
    const { rerender } = render(<LiveLocation deviceId="bindu-001" state={idle} fixes={[noFix]} now={now} onState={vi.fn()} />)
    expect(screen.getByText(/Location unavailable: the watch has no GPS fix right now/)).toBeInTheDocument()
    rerender(<LiveLocation deviceId="bindu-001" state={idle} fixes={[{ ...noFix, status: 'disabled' }]} now={now} onState={vi.fn()} />)
    expect(screen.getByText(/this watch has no GPS/)).toBeInTheDocument()
  })

  it('shows a server error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ error: 'Device not found' }, 404)))
    render(<LiveLocation deviceId="bindu-001" state={idle} fixes={[]} now={now} onState={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Start tracking' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not send: Device not found')
  })

  it('with an API key, embeds the map region (loading the Maps script)', () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key')
    render(<LiveLocation deviceId="bindu-001" state={idle} fixes={[fix(1, '2026-12-16T10:04:00Z')]} now={now} onState={vi.fn()} />)
    expect(screen.getByRole('region', { name: 'Map of the watch location' })).toBeInTheDocument()
    const s = document.head.querySelector<HTMLScriptElement>('script[src*="maps.googleapis.com"]')
    expect(s?.src).toContain('key=test-key')
    expect(s?.src).toContain('callback=__binduMapsReady')
  })
})

describe('LocationPreview', () => {
  it('falls back to the Map link without an API key', () => {
    render(<LocationPreview lat={17.385} lon={78.4867} fixAgeS={12} />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByRole('link', { name: 'Map' })).toBeInTheDocument()
    expect(screen.getByText(/GPS fix 12 sec/)).toBeInTheDocument()
  })

  it('shows a static map image linking to Google Maps when a key is set; link only if the image fails', async () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key')
    render(<LocationPreview lat={17.385} lon={78.4867} />)
    const img = screen.getByRole('img', { name: 'Map preview of the alert location' })
    expect(img).toHaveAttribute('src', staticMapUrl(17.385, 78.4867, 'test-key'))
    expect(img.closest('a')).toHaveAttribute('href', 'https://maps.google.com/?q=17.385000,78.486700')
    img.dispatchEvent(new Event('error'))
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull())
    expect(screen.getByRole('link', { name: 'Map' })).toBeInTheDocument()
  })

  it('renders nothing without coordinates', () => {
    const { container } = render(<LocationPreview lat={null} lon={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('loadMaps', () => {
  it('rejects without a key and loads the script only once', async () => {
    await expect(loadMaps('')).rejects.toThrow(/VITE_GOOGLE_MAPS_API_KEY/)
    const a = loadMaps('k1')
    const b = loadMaps('k1')
    expect(a).toBe(b)
    expect(document.head.querySelectorAll('script[src*="maps.googleapis.com"]')).toHaveLength(1)
    // simulate Google's bootstrap calling back
    const libs: Record<string, Record<string, unknown>> = {
      core: { LatLngBounds: class {} }, maps: { Map: class {}, Polyline: class {} }, marker: { Marker: class {} },
    }
    vi.stubGlobal('google', { maps: { importLibrary: (n: string) => Promise.resolve(libs[n]) } })
    ;(window as unknown as { __binduMapsReady: () => void }).__binduMapsReady()
    const api = await a
    expect(api.Map).toBe(libs.maps.Map)
    expect(api.Marker).toBe(libs.marker.Marker)
  })
})
