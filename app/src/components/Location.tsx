import { MapPin } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { mapsApiKey, mapsLink, staticMapUrl } from '../lib/maps'
import { fmtAge } from '../lib/time'

interface Props {
  lat?: number | null
  lon?: number | null
  fixAgeS?: number | null
}

/** "Map" link (Google Maps, new tab) + fix age for an event / alert location; nothing without a fix. */
export function Location({ lat, lon, fixAgeS }: Props) {
  const { t } = useTranslation()
  if (lat == null || lon == null) return null
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <a
        href={mapsLink(lat, lon)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center gap-1 font-semibold underline decoration-2 underline-offset-4"
      >
        <MapPin className="size-4" aria-hidden />
        {t('location.map')}
      </a>
      {fixAgeS != null && <span className="opacity-90"> {t('location.fixAge', { age: fmtAge(fixAgeS) })}</span>}
    </span>
  )
}

/**
 * Small map image (Maps Static API) that opens Google Maps, plus the "Map" link and fix age.
 * Falls back to the plain link without VITE_GOOGLE_MAPS_API_KEY or when the image fails to load.
 */
export function LocationPreview({ lat, lon, fixAgeS }: Props) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  const key = mapsApiKey()
  if (lat == null || lon == null) return null
  if (!key || failed) return <Location lat={lat} lon={lon} fixAgeS={fixAgeS} />
  return (
    <span className="mt-1 flex flex-col items-start gap-0.5">
      <a href={mapsLink(lat, lon)} target="_blank" rel="noopener noreferrer" className="block rounded-xl focus-visible:outline-2">
        <img
          src={staticMapUrl(lat, lon, key)}
          alt={t('location.previewAlt')}
          width={320}
          height={140}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-auto w-full max-w-80 rounded-xl border border-line/80 bg-sunken"
        />
      </a>
      <Location lat={lat} lon={lon} fixAgeS={fixAgeS} />
    </span>
  )
}
