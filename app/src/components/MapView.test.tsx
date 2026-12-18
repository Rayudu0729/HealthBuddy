import { render, screen } from '@testing-library/react'
import { resetMapsLoader } from '../lib/maps'
import { MapView } from './MapView'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  resetMapsLoader()
})

it('refits the map only when the positions change, not on every render', async () => {
  vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key')
  const fitBounds = vi.fn()
  class M { fitBounds = fitBounds; panTo() {} }
  class Drawn { setPosition() {} setPath() {} extend() {} }
  vi.stubGlobal('google', { maps: { importLibrary: async () => ({ Map: M, Marker: Drawn, Polyline: Drawn, Circle: Drawn, LatLngBounds: Drawn }) } })
  const trail = () => [{ lat: 17, lon: 78 }, { lat: 17.1, lon: 78 }]
  const { rerender } = render(<MapView points={trail()} label="map" fallback={null} />)
  ;(window as unknown as { __binduMapsReady: () => void }).__binduMapsReady()
  await vi.waitFor(() => expect(screen.getByRole('region')).toHaveAttribute('aria-busy', 'false'))
  rerender(<MapView points={trail()} label="map" fallback={null} />)
  expect(fitBounds).toHaveBeenCalledTimes(1)
  rerender(<MapView points={[...trail(), { lat: 17.2, lon: 78 }]} label="map" fallback={null} />)
  expect(fitBounds).toHaveBeenCalledTimes(2)
})
