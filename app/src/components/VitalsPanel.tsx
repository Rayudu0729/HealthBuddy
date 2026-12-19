import { Activity, Droplets, HeartPulse, type LucideIcon } from 'lucide-react'
import { motion } from 'motion/react'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { fmtInt, fmtPercent, fmtTime, timeAgo } from '../lib/time'
import type { Device, Vitals } from '../types'
import { Bone, TitleBone } from './brand/Loader'
import { AnimatedNumber, Card, CardTitle, Pill } from './ui'

/**
 * Tiny inline SVG line (no chart library). Values are drawn oldest -> newest, left -> right.
 * Draws in left to right by scaling a clip rect (transform only), with a soft area fill and an end dot.
 */
export function Sparkline({ values, label, width = 160, height = 36 }: { values: number[]; label: string; width?: number; height?: number }) {
  const id = useId().replace(/:/g, '')
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const xy = values.map((v, i) => [(i / (values.length - 1)) * (width - 6) + 3, height - 3 - ((v - min) / span) * (height - 6)] as const)
  const pts = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `M${xy[0][0].toFixed(1)},${height} L${pts.replace(/ /g, ' L')} L${xy[xy.length - 1][0].toFixed(1)},${height} Z`
  const [ex, ey] = xy[xy.length - 1]
  return (
    <svg className="mt-2 block h-10 w-full overflow-visible text-primary" preserveAspectRatio="none" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <defs>
        <linearGradient id={`fill-${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`clip-${id}`}>
          <motion.rect
            x="0"
            y="-4"
            width={width}
            height={height + 8}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.9, ease: [0.2, 0, 0, 1], delay: 0.15 }}
            style={{ originX: 0 }}
          />
        </clipPath>
      </defs>
      <g clipPath={`url(#clip-${id})`}>
        <path d={area} fill={`url(#fill-${id})`} />
        <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </g>
      {/* zero-length round-capped stroke: stays a circle although the SVG stretches */}
      <motion.path
        d={`M${ex.toFixed(1)},${ey.toFixed(1)} l0,0`}
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2, delay: 0.95 }}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function Metric({ icon: I, label, value, unit, children }: { icon: LucideIcon; label: string; value: number; unit: string; children?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line/60 bg-sunken/70 p-4">
      <div className="flex items-center gap-2 text-sm font-semibold text-muted">
        <I className="size-4" aria-hidden />
        {label}
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
        <AnimatedNumber value={value} className="font-display text-5xl leading-tight font-semibold" />
        <small className="text-base font-normal text-muted">{unit}</small>
      </div>
      {children}
    </div>
  )
}

/** Loading placeholder shaped like the vitals card (two metric tiles with a sparkline). */
export function VitalsSkeleton() {
  return (
    <div className="rounded-card border border-line/80 bg-surface p-4 shadow-card sm:p-5" aria-hidden="true">
      <TitleBone />
      <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="rounded-2xl border border-line/60 p-4">
            <Bone className="h-3.5 w-20" />
            <Bone className="mt-3 h-10 w-24" />
            <Bone className="mt-3 h-8 w-full" />
          </div>
        ))}
      </div>
      <Bone className="mt-4 h-3.5 w-40" />
    </div>
  )
}

/** Latest HR (and SpO2 when the reading has it) with age, sparklines and a short history list. `history` is newest first. */
export function VitalsPanel({ device, history, now }: { device: Device; history: Vitals[]; now: number }) {
  const { t } = useTranslation()
  const latest = history[0] ?? (device.vitals ? { ...device.vitals, id: -1 } : null)
  const chrono = history.slice(0, 30).reverse()
  // HR-only readings (HW-827) have no SpO2: show that tile only when the latest reading has one.
  const spo2 = latest?.spo2 ?? null
  return (
    <Card>
      <CardTitle icon={Activity} right={<Pill tone="warn">{t('vitals.uncalibrated')}</Pill>}>
        {t('vitals.title')}
      </CardTitle>
      {!latest ? (
        <p className="text-muted">{t('vitals.none')}</p>
      ) : (
        <>
          <div className={`grid grid-cols-1 gap-3 ${spo2 != null ? 'min-[400px]:grid-cols-2' : ''}`}>
            <Metric icon={HeartPulse} label={t('vitals.hr')} value={latest.hr} unit={t('vitals.bpm')}>
              <Sparkline values={chrono.map((v) => v.hr)} label={t('vitals.hrTrend')} />
            </Metric>
            {spo2 != null && (
              <Metric icon={Droplets} label={t('vitals.spo2')} value={spo2} unit={t('vitals.spo2Unit')}>
                <Sparkline values={chrono.flatMap((v) => (v.spo2 == null ? [] : [v.spo2]))} label={t('vitals.spo2Trend')} />
              </Metric>
            )}
          </div>
          <p className="mt-3 text-muted">{t('vitals.measured', { ago: timeAgo(latest.measured_at, now) })}</p>
          {history.length > 1 && (
            <details className="mt-1">
              <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-primary">
                {t('vitals.history', { count: history.length })}
              </summary>
              <ul className="divide-y divide-line rounded-xl border border-line">
                {history.slice(0, 20).map((v) => (
                  <li key={v.id} className="flex flex-wrap justify-between gap-x-4 px-3 py-2">
                    <span className="text-muted">{fmtTime(v.measured_at)}</span>
                    <span className="font-semibold tabular-nums">{v.spo2 == null ? t('vitals.rowHr', { hr: fmtInt(v.hr) }) : t('vitals.row', { hr: fmtInt(v.hr), spo2: fmtPercent(v.spo2) })}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </Card>
  )
}
