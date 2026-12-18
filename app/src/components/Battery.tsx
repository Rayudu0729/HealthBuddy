import { BatteryFull, BatteryLow, BatteryMedium, BatteryWarning } from 'lucide-react'
import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { fmtPercent } from '../lib/time'
import { Bone, TitleBone } from './brand/Loader'
import { AnimatedNumber, EASE_OUT } from './ui'

export const LOW_BATTERY = 15

function BatteryIcon({ percent }: { percent: number | null }) {
  const I = percent == null ? BatteryWarning : percent < LOW_BATTERY ? BatteryLow : percent < 60 ? BatteryMedium : BatteryFull
  return <I className="size-5 shrink-0" aria-hidden />
}

/** Battery percent with a warning badge below LOW_BATTERY %. */
export function Battery({ percent }: { percent: number | null }) {
  const { t } = useTranslation()
  if (percent == null)
    return (
      <span className="inline-flex items-center gap-1.5 text-muted">
        <BatteryIcon percent={null} />
        <span>{t('battery.unknown')}</span>
      </span>
    )
  const low = percent < LOW_BATTERY
  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${low ? 'text-alert-ink' : ''}`}>
      <BatteryIcon percent={percent} />
      <span>
        {t('battery.label', { percent: fmtPercent(percent) })}
        {low && <span className="ml-1.5 rounded-full bg-alert-soft px-2 py-px text-sm font-bold text-alert-ink">{t('battery.low')}</span>}
      </span>
    </span>
  )
}

/** Loading placeholder shaped like the device page battery card. */
export function BatterySkeleton() {
  return (
    <div className="rounded-card border border-line/80 bg-surface p-4 shadow-card sm:p-5" aria-hidden="true">
      <TitleBone />
      <Bone className="h-11 w-24" />
      <Bone className="mt-3 h-3 w-full rounded-full" />
      <Bone className="mt-3 h-3.5 w-36" />
    </div>
  )
}

/** Large gauge for the device page battery card. The number tweens; the bar grows with scaleX. */
export function BatteryGauge({ percent }: { percent: number | null }) {
  const { t } = useTranslation()
  const low = percent != null && percent < LOW_BATTERY
  const fill = low ? 'bg-alert' : percent != null && percent < 40 ? 'bg-warn' : 'bg-gradient-to-r from-primary to-ok'
  const level = Math.max(0, Math.min(100, percent ?? 0)) / 100
  return (
    <div>
      <div className="flex items-baseline gap-1">
        {percent == null ? (
          <span className="text-4xl font-bold">—</span>
        ) : (
          <>
            <AnimatedNumber value={percent} className="font-display text-5xl font-semibold" />
            <span className="text-lg text-muted">%</span>
          </>
        )}
      </div>
      <div
        className="mt-3 h-3 overflow-hidden rounded-full bg-sunken"
        // unknown battery: no value to report, so the bar is decorative (the "—" above says it)
        {...(percent == null
          ? { 'aria-hidden': true }
          : { role: 'meter', 'aria-label': t('battery.level'), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent })}
      >
        <motion.div
          className={`h-full origin-left rounded-full ${fill}`}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: level }}
          transition={{ duration: 0.6, ease: EASE_OUT }}
        />
      </div>
    </div>
  )
}
