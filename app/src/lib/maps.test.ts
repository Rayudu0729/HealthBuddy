import { afterEach, describe, expect, it, vi } from 'vitest'
import { mapsApiKey } from './maps'

type ConfigWindow = Window & { __BINDU_CONFIG__?: { mapsApiKey?: string } }

describe('mapsApiKey', () => {
  afterEach(() => {
    delete (window as ConfigWindow).__BINDU_CONFIG__
    vi.unstubAllEnvs()
  })

  it('prefers the runtime key from /config.js over the build-time key', () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'build-key')
    expect(mapsApiKey()).toBe('build-key')
    ;(window as ConfigWindow).__BINDU_CONFIG__ = { mapsApiKey: ' runtime-key ' }
    expect(mapsApiKey()).toBe('runtime-key')
    ;(window as ConfigWindow).__BINDU_CONFIG__ = { mapsApiKey: '' }
    expect(mapsApiKey()).toBe('build-key')
  })
})
