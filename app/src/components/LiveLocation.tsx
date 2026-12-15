import { Crosshair, LocateFixed, Square } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import type { LatLon } from '../lib/maps'
import { fmtAge, fmtTime, timeAgo } from '../lib/time'
import type { LocationFix, LocationState } from '../types'
import { Location } from './Location'
import { MapView } from './MapView'
import { btn, Pill } from './ui'

/** Newest SOS / FALL event location (the watch attaches one when it has a recent fix). */
export interface EventLocation {
  lat: number
  lon: number
  fixAgeS: number | null
  at: string
  what: string
}

interface Props {
  deviceId: string
  state?: LocationState
  /** this device's on-demand fixes, newest first */
  fixes: LocationFix[]
  fallback?: EventLocation
  now: number
  onState: (s: LocationState) => void
}

const ts = (iso: string | null | undefined) => Date.parse(iso ?? '') || 0

/** Device page location: "Locate now", live tracking, embedded map with pin + trail, fix age and "no fix" states. */
export function LiveLocation({ deviceId, state, fixes, fallback, now, onState }: Props) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const tracking = !!state?.tracking && ts(state.track_until) > now
  const locating = !!state?.locate_pending
  const latestAnswer = fixes[0]
  const latestFix = fixes.find((f) => f.status === 'fix' && f.lat != null && f.lon != null)

  // Pin: newest of the on-demand fix and the SOS / FALL location.
  const pin =
    latestFix && (!fallback || ts(latestFix.received_at) >= ts(fallback.at))
      ? { lat: latestFix.lat!, lon: latestFix.lon!, fixAgeS: latestFix.fix_age_s, at: latestFix.received_at, what: '' }
      : fallback
  const trail: LatLon[] = tracking
    ? fixes
        .filter((f) => f.status === 'fix' && f.lat != null && f.lon != null && ts(f.received_at) >= ts(state!.track_started_at))
        .map((f) => ({ lat: f.lat!, lon: f.lon! }))
        .reverse()
    : []
  const points: LatLon[] = trail.length ? trail : pin ? [{ lat: pin.lat, lon: pin.lon }] : []
  // The watch's newest answer was "no fix" / "GPS off" (newer than the pin).
  const unavailable = latestAnswer && latestAnswer.status !== 'fix' && ts(latestAnswer.received_at) >= ts(pin?.at) ? latestAnswer : null

  const run = async (fn: () => Promise<{ state: LocationState }>) => {
    setBusy(true)
    setError(null)
    try {
      onState((await fn()).state)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const coords = pin && (
    <div>
      <p className="font-semibold tabular-nums" aria-label={t('location.coords')}>
        {pin.lat.toFixed(5)}, {pin.lon.toFixed(5)}
      </p>
      <p className="text-sm text-muted">
        {pin.what
          ? t('location.from', { what: t(`event.${pin.what}`, { defaultValue: pin.what }), ago: timeAgo(pin.at, now) })
          : t('location.received', { ago: timeAgo(pin.at, now) })}
        {pin.fixAgeS != null && ` ${t('location.fixAge', { age: fmtAge(pin.fixAgeS) })}`}
      </p>
      <div className="text-primary">
        <Location lat={pin.lat} lon={pin.lon} />
      </div>
    </div>
  )

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button className={btn('primary', 'min-h-12 flex-1')} onClick={() => void run(() => api.locate(deviceId))} disabled={busy || locating}>
          <LocateFixed className="size-5" aria-hidden />
          {locating ? t('location.locating') : t('location.locate')}
        </button>
        {tracking ? (
          <button className={btn('danger', 'min-h-12 flex-1')} onClick={() => void run(() => api.stopTracking(deviceId))} disabled={busy}>
            <Square className="size-5" aria-hidden />
            {t('location.stopTracking')}
          </button>
        ) : (
          <button className={btn('secondary', 'min-h-12 flex-1')} onClick={() => void run(() => api.startTracking(deviceId))} disabled={busy}>
            <Crosshair className="size-5" aria-hidden />
            {t('location.startTracking')}
          </button>
        )}
      </div>

      <div aria-live="polite" className="flex flex-col gap-1 text-sm">
        {locating && <p className="text-muted">{t('location.locateHelp')}</p>}
        {tracking && (
          <p>
            <Pill tone="ok">{t('location.live')}</Pill>{' '}
            {t('location.trackingUntil', { interval: fmtAge(state!.track_interval_s ?? 15), time: fmtTime(state!.track_until) })}
          </p>
        )}
        {unavailable && (
          <p className="font-semibold text-warn-ink">
            {t('location.unavailable')}: {t(unavailable.status === 'disabled' ? 'location.gpsOff' : 'location.noFix')}{' '}
            <span className="font-normal text-muted">({timeAgo(unavailable.received_at, now)})</span>
          </p>
        )}
        {error && (
          <p role="alert" className="font-semibold text-alert-ink">
            {t('location.actionFailed', { error })}
          </p>
        )}
      </div>

      {points.length > 0 ? (
        <>
          <MapView points={points} label={t('location.mapLabel')} fallback={null} />
          {coords}
        </>
      ) : (
        <p className="text-muted">{t('location.none')}</p>
      )}
    </div>
  )
}
