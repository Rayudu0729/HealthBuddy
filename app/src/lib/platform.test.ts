import { callUrl } from '../call'
import { alertText, shouldNotify } from './notifications'
import { apiUrl, getToken, isNative, streamUrl, wsOrigin } from './platform'
import type { Alert } from '../types'

test('web build: same origin, no token, native code inactive', () => {
  expect(isNative).toBe(false)
  expect(getToken()).toBeNull()
  expect(apiUrl('/devices')).toBe('/api/v1/devices')
  expect(streamUrl()).toBe('/api/v1/stream')
})

test('native URLs use VITE_API_BASE and pass the token where headers are impossible', () => {
  const base = 'https://bindu.example.com'
  expect(apiUrl('/devices', base)).toBe('https://bindu.example.com/api/v1/devices')
  expect(streamUrl(base, 'a b')).toBe('https://bindu.example.com/api/v1/stream?access_token=a%20b')
  expect(wsOrigin(base, { protocol: 'https:', host: 'localhost' })).toBe('wss://bindu.example.com')
  expect(wsOrigin('http://10.0.2.2:3000', { protocol: 'https:', host: 'localhost' })).toBe('ws://10.0.2.2:3000')
  expect(callUrl('b 1', { protocol: 'https:', host: 'localhost' }, base, 'tok')).toBe(
    'wss://bindu.example.com/api/v1/call/ws?device=b%201&access_token=tok',
  )
})

const alert = (over: Partial<Alert> = {}): Alert =>
  ({
    id: 1, device_id: 'bindu-001', event_id: 'e', type: 'SOS', value: null, source: 'device', state: 'open',
    created_at: new Date().toISOString(), acknowledged_at: null, acknowledged_by: null,
    sms: { status: 'none', attempts: 0, last_error: null, sent_at: null },
    ...over,
  }) as Alert

test('only new, open, recent SOS / FALL / MISSED_CALL alerts notify', () => {
  expect(shouldNotify(alert(), new Set())).toBe(true)
  expect(shouldNotify(alert({ type: 'MISSED_CALL' }), new Set())).toBe(true)
  expect(shouldNotify(alert({ type: 'STRAP_OPEN' }), new Set())).toBe(false)
  expect(shouldNotify(alert({ state: 'acknowledged' }), new Set())).toBe(false)
  expect(shouldNotify(alert(), new Set([1]))).toBe(false)
  expect(shouldNotify(alert({ created_at: new Date(Date.now() - 3600_000).toISOString() }), new Set())).toBe(false)
  expect(alertText(alert({ type: 'FALL' }), 'Grandma').title).toBe('Bindu: Possible fall')
})
