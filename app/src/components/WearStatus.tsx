import { Activity } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { timeAgo } from '../lib/time'
import type { Device } from '../types'
import { Pill } from './ui'

/** R3 live status: worn / not worn from the strap sensor (unknown until it reports). */
export function WornPill({ worn }: { worn: Device['worn'] }) {
  const { t } = useTranslation()
  if (worn == null) return <Pill tone="neutral">{t('wear.unknown')}</Pill>
  return <Pill tone={worn ? 'ok' : 'warn'}>{t(worn ? 'wear.worn' : 'wear.notWorn')}</Pill>
}

/** "Last event: SOS, 3 minutes ago" (heartbeats excluded by the API). */
export function LastEvent({ event, now }: { event: Device['last_event']; now: number }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex items-center gap-1.5 text-muted">
      <Activity className="size-4 shrink-0" aria-hidden />
      {event
        ? t('wear.lastEvent', { event: t(`event.${event.type}`, { defaultValue: event.type }), ago: timeAgo(event.at, now) })
        : t('wear.noEvent')}
    </span>
  )
}
