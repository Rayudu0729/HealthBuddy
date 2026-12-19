/**
 * Google Maps without an npm dependency: a small script-tag loader for the Maps JavaScript API
 * (Device page map) and Static Maps URLs (inline previews on alert / event rows).
 * Key: window.__BINDU_CONFIG__.mapsApiKey (served by the backend at /config.js from GOOGLE_MAPS_API_KEY),
 * else VITE_GOOGLE_MAPS_API_KEY (baked in at build time). Restrict it by HTTP referrer / app in Google Cloud. Without a key the app shows plain "Map" links instead.
 */

export interface LatLon {
  lat: number
  lon: number
}

/** The few Maps JS classes the app uses (typed loosely: no @types/google.maps dependency). */
interface GLatLng {
  lat: number
  lng: number
}
export interface GMap {
  setCenter(c: GLatLng): void
  setZoom(z: number): void
  panTo(c: GLatLng): void
  fitBounds(b: unknown, padding?: number): void
  addListener(event: 'click', fn: (e: { latLng?: { lat(): number; lng(): number } }) => void): void
}
/** Something drawn on a map; setMap(null) removes it. */
export interface Removable {
  setMap(m: GMap | null): void
}
export interface GMarker extends Removable {
  setPosition(c: GLatLng): void
  setTitle(t: string): void
}
export interface GPolyline {
  setPath(p: GLatLng[]): void
}
export interface GBounds {
  extend(c: GLatLng): void
}
export interface MapsApi {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => GMap
  Marker: new (opts: Record<string, unknown>) => GMarker
  Polyline: new (opts: Record<string, unknown>) => GPolyline
  Circle: new (opts: Record<string, unknown>) => Removable
  LatLngBounds: new () => GBounds
}

type MapsWindow = Window & {
  google?: { maps?: { importLibrary?: (name: string) => Promise<Record<string, unknown>> } }
  __binduMapsReady?: () => void
  gm_authFailure?: () => void
}

export const mapsApiKey = (): string => {
  const runtime = (window as Window & { __BINDU_CONFIG__?: { mapsApiKey?: string } }).__BINDU_CONFIG__?.mapsApiKey
  return (runtime || import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim()
}

export const toLatLng = (p: LatLon): GLatLng => ({ lat: p.lat, lng: p.lon })

/** Google Maps search link (opens the app / a new tab). */
export const mapsLink = (lat: number, lon: number) => `https://maps.google.com/?q=${lat.toFixed(6)},${lon.toFixed(6)}`

/** Static Maps image (needs the Maps Static API enabled for the key). */
export function staticMapUrl(lat: number, lon: number, key = mapsApiKey(), size = '320x140') {
  const at = `${lat.toFixed(6)},${lon.toFixed(6)}`
  return `https://maps.googleapis.com/maps/api/staticmap?center=${at}&zoom=15&size=${size}&scale=2&markers=color:red%7C${at}&key=${encodeURIComponent(key)}`
}

let loading: Promise<MapsApi> | null = null
let authFailed = false
const authListeners = new Set<() => void>()

/** Called when Google rejects the key (wrong referrer, API not enabled ...). */
export function onMapsAuthFailure(fn: () => void): () => void {
  if (authFailed) fn()
  authListeners.add(fn)
  return () => authListeners.delete(fn)
}

/** Loads the Maps JavaScript API once (weekly channel, async bootstrap) and its maps / marker libraries. */
export function loadMaps(key = mapsApiKey()): Promise<MapsApi> {
  if (!key) return Promise.reject(new Error('VITE_GOOGLE_MAPS_API_KEY not set'))
  if (loading) return loading
  const w = window as MapsWindow
  loading = new Promise<MapsApi>((resolve, reject) => {
    w.gm_authFailure = () => {
      authFailed = true
      for (const fn of authListeners) fn()
    }
    w.__binduMapsReady = () => {
      const lib = w.google?.maps?.importLibrary
      if (!lib) return reject(new Error('Maps API missing importLibrary'))
      Promise.all([lib('core'), lib('maps'), lib('marker')]).then(
        ([core, maps, marker]) =>
          resolve({ Map: maps.Map, Polyline: maps.Polyline, Circle: maps.Circle, Marker: marker.Marker, LatLngBounds: core.LatLngBounds } as MapsApi),
        reject,
      )
    }
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__binduMapsReady`
    s.async = true
    s.onerror = () => {
      s.remove()
      loading = null // allow a retry later (e.g. offline at first)
      reject(new Error('Google Maps failed to load'))
    }
    document.head.appendChild(s)
  })
  return loading
}

/** Tests only. */
export function resetMapsLoader() {
  loading = null
  authFailed = false
  authListeners.clear()
}
