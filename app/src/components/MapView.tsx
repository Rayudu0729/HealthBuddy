import { useEffect, useRef, useState, type ReactNode } from 'react'
import { loadMaps, mapsApiKey, onMapsAuthFailure, toLatLng, type GMap, type GMarker, type GPolyline, type LatLon, type MapsApi } from '../lib/maps'

interface Props {
  /** oldest -> newest; the pin is on the last point, a trail line joins them when there are several */
  points: LatLon[]
  /** accessible name of the map region */
  label: string
  /** shown while there is no key, if the API fails to load or Google rejects the key */
  fallback: ReactNode
  className?: string
}

/** Embedded Google Map (Maps JavaScript API) with one pin and an optional trail; follows the system light/dark scheme. */
export function MapView({ points, label, fallback, className = '' }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const objs = useRef<{ api: MapsApi; map: GMap; marker: GMarker; line: GPolyline } | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const hasPoints = points.length > 0
  const first = points[0]

  // Create the map once there is something to show.
  useEffect(() => {
    if (!hasPoints || objs.current) return
    let alive = true
    const off = onMapsAuthFailure(() => alive && setStatus('failed'))
    loadMaps().then(
      (api) => {
        if (!alive || !el.current || !first) return
        const center = toLatLng(first)
        const map = new api.Map(el.current, {
          center, zoom: 16, colorScheme: 'FOLLOW_SYSTEM', streetViewControl: false, mapTypeControl: false, fullscreenControl: true,
        })
        const marker = new api.Marker({ map, position: center })
        const line = new api.Polyline({ map, path: [], strokeColor: '#0b6e66', strokeOpacity: 0.9, strokeWeight: 4 })
        objs.current = { api, map, marker, line }
        setStatus('ready')
      },
      () => alive && setStatus('failed'),
    )
    return () => {
      alive = false
      off()
    }
  }, [hasPoints, first])

  // Move the pin, redraw the trail, keep it in view. Only when the positions change: the page renders
  // every second and refitting each time costs memory and undoes the user's own pan / zoom.
  const path = points.map((p) => `${p.lat},${p.lon}`).join(' ')
  useEffect(() => {
    const o = objs.current
    if (status !== 'ready' || !o || !points.length) return
    const last = toLatLng(points[points.length - 1])
    o.marker.setPosition(last)
    o.line.setPath(points.length > 1 ? points.map(toLatLng) : [])
    if (points.length > 1) {
      const b = new o.api.LatLngBounds()
      for (const p of points) b.extend(toLatLng(p))
      o.map.fitBounds(b, 40)
    } else {
      o.map.panTo(last)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- path stands for points
  }, [path, status])

  if (!hasPoints || status === 'failed' || !mapsApiKey()) return <>{fallback}</>
  return (
    <div
      ref={el}
      role="region"
      aria-label={label}
      aria-busy={status === 'loading'}
      className={`h-64 w-full overflow-hidden rounded-2xl border border-line/80 bg-sunken ${className}`}
    />
  )
}
