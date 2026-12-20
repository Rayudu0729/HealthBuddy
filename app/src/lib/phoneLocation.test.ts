import { phoneFix } from './phoneLocation'

const geo = (getCurrentPosition: unknown) => vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('returns the position with its age', async () => {
  geo((ok: PositionCallback) => ok({ coords: { latitude: 17.385, longitude: 78.4867 }, timestamp: Date.now() - 5000 } as GeolocationPosition))
  expect(await phoneFix()).toEqual({ lat: 17.385, lon: 78.4867, fix_age_s: 5 })
})

it('returns null when location is denied or not supported', async () => {
  geo((_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code: 1 } as GeolocationPositionError))
  expect(await phoneFix()).toBeNull()
  vi.stubGlobal('navigator', {})
  expect(await phoneFix()).toBeNull()
})

it('gives up after the wait limit when the permission prompt is never answered', async () => {
  vi.useFakeTimers()
  geo(() => {})
  const p = phoneFix(4000)
  await vi.advanceTimersByTimeAsync(4000)
  expect(await p).toBeNull()
})
