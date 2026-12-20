import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './auth'
import { ONBOARDED_KEY } from './components/Onboarding'
import type { Alert, Device, DeviceEvent } from './types'

// Main flow through the real pages and providers; only the network is faked.
const at = new Date().toISOString()
const device: Device = {
  id: 'w1', name: 'Amma', last_seen: at, status: 'online', open_alerts: 0, battery: 82, battery_at: at,
  language: 'te', vitals: { hr: 74, spo2: 97, measured_at: at }, worn: true, last_event: { type: 'STRAP_CLOSED', at },
}
const sos: Alert = {
  id: 7, device_id: 'w1', event_id: 'e7', type: 'SOS', value: null, source: 'device', state: 'open', created_at: at,
  acknowledged_at: null, acknowledged_by: null, lat: 17.385, lon: 78.4867, fix_age_s: 4,
  sms: { status: 'sent', attempts: 1, last_error: null, sent_at: at },
}
const event: DeviceEvent = { id: 1, device_id: 'w1', event_id: 'e1', type: 'STRAP_CLOSED', value: null, mode: 'DAY', source: 'device', device_ts: at, received_at: at }

class FakeEventSource extends EventTarget {
  static CLOSED = 2
  static last: FakeEventSource
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  close = vi.fn()
  constructor() {
    super()
    FakeEventSource.last = this
    setTimeout(() => this.onopen?.(), 0)
  }
  push(type: string, data: unknown) {
    act(() => void this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) })))
  }
}

type Call = { method: string; path: string; body: unknown }
let calls: Call[]

function start(path: string, role: 'caregiver' | 'wearer' | null) {
  const me = { id: 1, email: 'a@x.io', name: 'Asha', phone: '+919876543210', role }
  let signedIn = role !== null
  calls = []
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const p = url.replace(/^.*\/api\/v1/, '').replace(/\?.*$/, '')
    const method = init.method ?? 'GET'
    calls.push({ method, path: p, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    if (p === '/auth/login') signedIn = true
    if (p === '/auth/me' || p === '/auth/login') {
      return signedIn ? json({ caregiver: { ...me, role: role ?? 'caregiver' } }) : json({ error: 'Not signed in' }, 401)
    }
    if (p === '/devices') return json({ devices: [device] })
    if (p.endsWith('/sos')) return json({ event: { ...event, type: 'SOS' }, alert: sos }, 201)
    if (p.endsWith('/acknowledge')) return json({ alert: { ...sos, state: 'acknowledged', acknowledged_at: at, acknowledged_by: 'Asha' } })
    if (p.endsWith('/events')) return json({ events: [event] })
    if (p.endsWith('/location')) {
      return json({ state: { device_id: 'w1', locate_pending: false, locate_requested_at: null, tracking: false, track_interval_s: null, track_started_at: null, track_until: null }, fixes: [] })
    }
    return json({ alerts: [], exchanges: [], vitals: [], zones: [], contacts: [], servers: [], caregivers: [], invites: [] })
  }))
  return render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>)
}

beforeEach(() => {
  localStorage.setItem(ONBOARDED_KEY, '1')
  vi.stubGlobal('confirm', () => true)
})
afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'geolocation')
  localStorage.clear()
})

it('caregiver signs in, sees the watch, gets a live SOS and acknowledges it', async () => {
  start('/login', null)
  await userEvent.type(await screen.findByLabelText('Email'), 'a@x.io')
  await userEvent.type(screen.getByLabelText('Password'), 'longpassword')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))

  expect((await screen.findAllByText(/82\s?%/)).length).toBeGreaterThan(0)
  expect(screen.getAllByText('Amma').length).toBeGreaterThan(0)

  FakeEventSource.last.push('alert', sos)
  await userEvent.click(await screen.findByRole('button', { name: /^Acknowledge/ }))
  expect(calls).toContainEqual({ method: 'POST', path: '/alerts/7/acknowledge', body: undefined })
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: /^Acknowledge/ })).toBeNull())
})

it('caregiver watch page: live status and timeline, no SOS button', async () => {
  start('/devices/w1', 'caregiver')
  expect(await screen.findByRole('heading', { name: /Amma/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Send SOS' })).toBeNull()
  FakeEventSource.last.push('event', { ...event, id: 2, event_id: 'e2', type: 'FALL', lat: 17.385, lon: 78.4867, fix_age_s: 4 })
  FakeEventSource.last.push('device', { ...device, battery: 9 })
  expect((await screen.findAllByText(/fall/i)).length).toBeGreaterThan(0)
  expect((await screen.findAllByText(/low battery/i)).length).toBeGreaterThan(0)
})

it('wearer sends SOS with the phone location and has no caregiver controls', async () => {
  Object.defineProperty(navigator, 'geolocation', { // jsdom has none
    configurable: true,
    value: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 17.385, longitude: 78.4867 }, timestamp: Date.now() } as GeolocationPosition) },
  })
  start('/devices/w1', 'wearer')
  await userEvent.click(await screen.findByRole('button', { name: 'Send SOS' }))
  expect(await screen.findByText('SOS sent. Your caregivers are being alerted.')).toBeInTheDocument()
  expect(calls.find((c) => c.path === '/devices/w1/sos')).toMatchObject({ method: 'POST', body: { lat: 17.385, lon: 78.4867 } })
  expect(screen.queryByRole('button', { name: /Call watch/ })).toBeNull()
})

it('alerts page lists an open alert, settings page switches the language', async () => {
  const page = start('/alerts', 'caregiver')
  expect(await screen.findByText('No open alerts')).toBeInTheDocument()
  FakeEventSource.last.push('alert', sos)
  expect(await screen.findByRole('button', { name: /^Acknowledge/ })).toBeInTheDocument()
  page.unmount()

  start('/settings', 'caregiver')
  const langs = await screen.findByRole('group', { name: 'App language' })
  await userEvent.click(within(langs).getByRole('radio', { name: /తెలుగు/ }))
  expect(await screen.findByRole('group', { name: 'యాప్ భాష' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: /English/ }))
})
