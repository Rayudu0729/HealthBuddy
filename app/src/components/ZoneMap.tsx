import { useEffect, useRef, useState, type ReactNode } from 'react'
import { loadMaps, mapsApiKey, onMapsAuthFailure, toLatLng, type GMap, type LatLon, type MapsApi, type Removable } from '../lib/maps'
import type { Zone } from '../types'

type Circle = Pick<Zone, 'lat' | 'lon' | 'radius_m' | 'kind'>

interface Props {
  zones: Zone[]
  /** zone being added */
  draft: Circle | null
  /** latest watch position */
  person: LatLon | null
  onPick: (p: LatLon) => void
  label: string
  /** shown without a key or when Google rejects it */
  fallback: ReactNode
}

const COLOR = { safe: '#15803d', unsafe: '#b91c1c' }
/** Nothing to centre on yet: all of India. */
const INDIA: LatLon = { lat: 21, lon: 78.5 }

/** Google Map showing the zones as circles and the watch as a pin; a tap picks the centre of a new zone. */
export function ZoneMap({ zones, draft, person, onPick, label, fallback }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const pick = useRef(onPick)
  const [g, setG] = useState<{ api: MapsApi; map: GMap } | null>(null)
  const [failed, setFailed] = useState(false)
  const centred = useRef(false)
  useEffect(() => {
    pick.current = onPick
  }, [onPick])

  useEffect(() => {
    let alive = true
    const off = onMapsAuthFailure(() => alive && setFailed(true))
    loadMaps().then(
      (api) => {
        if (!alive || !el.current) return
        const map = new api.Map(el.current, {
          center: toLatLng(INDIA), zoom: 4, colorScheme: 'FOLLOW_SYSTEM', streetViewControl: false, mapTypeControl: true, fullscreenControl: true, clickableIcons: false,
        })
        map.addListener('click', (e) => e.latLng && pick.current({ lat: e.latLng.lat(), lon: e.latLng.lng() }))
        setG({ api, map })
      },
      () => alive && setFailed(true),
    )
    return () => {
      alive = false
      off()
    }
  }, [])

  // Zoom in once, on the watch or the first zone. Zones are a few metres wide, so close.
  const start = person ?? zones[0] ?? null
  useEffect(() => {
    if (!g || !start || centred.current) return
    centred.current = true
    g.map.setCenter(toLatLng(start))
    g.map.setZoom(19)
  }, [g, start])

  useEffect(() => {
    if (!g) return
    const drawn: Removable[] = []
    for (const z of draft ? [...zones, draft] : zones) {
      const color = COLOR[z.kind]
      // clickable: false lets a tap inside a circle reach the map
      drawn.push(new g.api.Circle({
        map: g.map, center: toLatLng(z), radius: z.radius_m, clickable: false,
        strokeColor: color, strokeWeight: z === draft ? 4 : 2, fillColor: color, fillOpacity: 0.2,
      }))
    }
    if (draft) drawn.push(new g.api.Marker({ map: g.map, position: toLatLng(draft), clickable: false }))
    return () => drawn.forEach((d) => d.setMap(null))
  }, [g, zones, draft])

  const lat = person?.lat
  const lon = person?.lon
  useEffect(() => {
    if (!g || lat == null || lon == null) return
    const m = new g.api.Marker({ map: g.map, position: { lat, lng: lon }, clickable: false, label: '🧍' })
    return () => m.setMap(null)
  }, [g, lat, lon])

  if (failed || !mapsApiKey()) return <>{fallback}</>
  return <div ref={el} role="region" aria-label={label} aria-busy={!g} className="h-80 w-full overflow-hidden rounded-2xl border border-line/80 bg-sunken" />
}
