import { MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'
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
        href={`https://maps.google.com/?q=${lat.toFixed(6)},${lon.toFixed(6)}`}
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
