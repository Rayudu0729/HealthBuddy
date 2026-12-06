import { useTranslation } from 'react-i18next'
import type { DeviceStatus } from '../types'
import { Pill, type PillTone } from './ui'

const TONE: Record<DeviceStatus, PillTone> = { online: 'ok', stale: 'warn', offline: 'neutral' }
const DOT: Record<DeviceStatus, string> = { online: 'bg-ok', stale: 'bg-warn', offline: 'bg-muted' }

export function StatusBadge({ status }: { status: DeviceStatus }) {
  const { t } = useTranslation()
  return (
    <Pill tone={TONE[status]}>
      <span className="relative flex size-2" aria-hidden="true">
        {status === 'online' && <span className="absolute inset-0 animate-ping rounded-full bg-ok opacity-50" />}
        <span className={`relative size-2 rounded-full ${DOT[status]}`} />
      </span>
      {t(`status.${status}`)}
    </Pill>
  )
}

/** Status dot only (sidebar / compact lists); the label is for screen readers. */
export function StatusDot({ status }: { status: DeviceStatus }) {
  const { t } = useTranslation()
  return <span className={`inline-block size-2.5 shrink-0 rounded-full ${DOT[status]}`} role="img" aria-label={t(`status.${status}`)} />
}

export function SimulatedBadge({ source }: { source: string }) {
  const { t } = useTranslation()
  return source === 'simulated' ? (
    <span className="inline-flex items-center rounded-full border border-dashed border-current px-2 py-px text-xs font-bold tracking-wide opacity-90">
      {t('common.simulated')}
    </span>
  ) : null
}
