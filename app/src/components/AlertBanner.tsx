import { Check, MapPinOff, PhoneMissed, Phone, Siren, Watch } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { api, ApiError } from '../lib/api'
import { fmtTime } from '../lib/time'
import type { Alert } from '../types'
import { Location, LocationPreview } from './Location'
import { alertSpeech, SpeakButton } from './ReadAloud'
import { SimulatedBadge } from './StatusBadge'
import { btn, SPRING } from './ui'

/** SOS and FALL are the emergencies: full-width red card with big actions. */
export const isCritical = (a: Pick<Alert, 'type'>) => a.type === 'SOS' || a.type === 'FALL'

/**
 * Animated list of alerts. Alerts are never hidden or delayed: present ones render at once
 * (initial={false}), new ones spring in with transform only (always fully opaque), and an
 * acknowledged one fades out while the rest slide up (popLayout + layout).
 */
export function AlertStack<T extends { id: number }>({ items, children }: { items: T[]; children: (a: T) => ReactNode }) {
  return (
    <AnimatePresence initial={false} mode="popLayout">
      {items.map((a) => (
        <motion.div
          key={a.id}
          layout="position"
          initial={{ y: -16, scale: 0.97 }}
          animate={{ y: 0, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.18 } }}
          transition={SPRING}
        >
          {children(a)}
        </motion.div>
      ))}
    </AnimatePresence>
  )
}

interface Props {
  alert: Alert
  onAcknowledged?: (a: Alert) => void
  /** shows a Call button (critical alerts) */
  onCall?: () => void
  callBusy?: boolean
  /** device name shown above the title (lists across devices) */
  deviceName?: string
}

export function AlertBanner({ alert, onAcknowledged, onCall, callBusy = false, deviceName }: Props) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function ack() {
    setBusy(true)
    setErr(null)
    try {
      const r = await api.acknowledge(alert.id)
      onAcknowledged?.(r.alert)
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 0 ? e.message : t('alert.ackFailed'))
    } finally {
      setBusy(false)
    }
  }

  const title = t(`alertType.${alert.type}`, { defaultValue: alert.type }) + (alert.zone ? `: ${alert.zone}` : '')
  const ackLabel = busy ? t('alert.acknowledging') : t('alert.acknowledge')
  const spoken = alertSpeech(t, alert, deviceName ?? alert.device_id)

  if (isCritical(alert)) {
    return (
      <div
        className="relative overflow-hidden rounded-card bg-gradient-to-br from-alert to-alert-strong p-5 text-on-alert shadow-xl shadow-alert/30 ring-1 ring-white/10 sm:p-6 lg:flex lg:items-center lg:gap-6"
        role="alert"
      >
        {/* soft highlight, decorative */}
        <span className="pointer-events-none absolute -top-24 -right-16 size-64 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
        <div className="relative flex items-start gap-4 lg:min-w-0 lg:flex-1">
          <span className="relative grid size-14 shrink-0 place-items-center rounded-full bg-white/15">
            <span className="absolute inset-0 animate-pulse-ring rounded-full bg-white/40" aria-hidden="true" />
            <span className="absolute inset-0 animate-pulse-ring rounded-full bg-white/25 [animation-delay:1.2s]" aria-hidden="true" />
            <Siren className="relative size-7" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            {deviceName && <div className="text-sm font-semibold tracking-wide uppercase opacity-90">{deviceName}</div>}
            <div className="flex flex-wrap items-center gap-2">
              <strong className="font-display text-[clamp(1.5rem,1.2rem+1.4vw,2.25rem)] leading-tight font-semibold">{title}</strong>{' '}
              <SimulatedBadge source={alert.source} />
            </div>
            <div className="mt-1 opacity-95">
              {fmtTime(alert.created_at)} <LocationPreview lat={alert.lat} lon={alert.lon} fixAgeS={alert.fix_age_s} />
            </div>
            {err && <div className="mt-2 rounded-lg bg-black/20 px-3 py-2 font-semibold">{err}</div>}
          </div>
        </div>
        <div className="relative mt-5 grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 lg:mt-0 lg:w-[26rem] lg:shrink-0">
          <button className={btn('onDark', 'min-h-14 text-lg')} onClick={ack} disabled={busy}>
            <Check className="size-6" aria-hidden />
            {ackLabel}
          </button>
          {onCall && (
            <button className={btn('ghostOnDark', 'min-h-14 text-lg')} onClick={onCall} disabled={callBusy}>
              <Phone className="size-6" aria-hidden />
              {t('alert.callWatch')}
            </button>
          )}
          <SpeakButton text={spoken} variant="ghostOnDark" btnClass="min-h-14 text-lg" />
        </div>
      </div>
    )
  }

  const Icon = alert.type === 'MISSED_CALL' ? PhoneMissed : alert.type === 'ZONE_LEFT' || alert.type === 'ZONE_UNSAFE' ? MapPinOff : Watch
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3 rounded-card border border-warn/50 bg-warn-soft p-4 text-warn-ink shadow-card" role="alert">
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-warn/15">
        <Icon className="size-6" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        {deviceName && <div className="text-sm font-semibold tracking-wide uppercase">{deviceName}</div>}
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-lg">{title}</strong> <SimulatedBadge source={alert.source} />
        </div>
        <div className="flex flex-wrap items-center gap-x-3">
          {fmtTime(alert.created_at)} <Location lat={alert.lat} lon={alert.lon} fixAgeS={alert.fix_age_s} />
        </div>
        {err && <div className="font-semibold text-alert-ink">{err}</div>}
      </div>
      <SpeakButton text={spoken} className="w-full sm:w-auto sm:self-center" />
      <button className={btn('secondary', 'w-full sm:w-auto sm:self-center')} onClick={ack} disabled={busy}>
        <Check className="size-5" aria-hidden />
        {ackLabel}
      </button>
    </div>
  )
}
