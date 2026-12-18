import type { LucideIcon } from 'lucide-react'
import { animate, motion, stagger, useMotionValue, useReducedMotionConfig, type Variants } from 'motion/react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { fmtInt } from '../lib/time'
import { Scene, Spot, type SpotName } from './brand/Scene'

/** Shared easing / timings (150–400 ms). */
export const EASE_OUT = [0.2, 0, 0, 1] as const
export const SPRING = { type: 'spring', stiffness: 420, damping: 32, mass: 0.9 } as const

/**
 * Shared look for buttons; every size keeps a >= 44px tap target.
 * Press scales down everywhere; the hover lift only applies on hover-capable devices
 * (Tailwind v4 wraps hover: in @media (hover: hover)). Only transform is transitioned.
 */
const BTN_BASE =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-5 font-semibold ' +
  'transition-transform duration-150 ease-out-soft active:scale-[0.97] enabled:hover:-translate-y-px ' +
  'disabled:cursor-default disabled:opacity-60 cursor-pointer select-none'

const BTN_VARIANT = {
  primary: 'bg-primary text-on-primary shadow-sm shadow-primary/25 hover:bg-primary-strong',
  secondary: 'border border-line bg-surface text-ink shadow-xs hover:bg-sunken',
  danger: 'bg-alert text-on-alert shadow-sm shadow-alert/25 hover:bg-alert-strong',
  /** white button on a red / teal card */
  onDark: 'bg-white text-alert-strong shadow-sm hover:bg-white/90',
  ghostOnDark: 'border-2 border-white/80 text-white hover:bg-white/10',
  /** no colours: caller supplies them */
  bare: '',
} as const

export type ButtonVariant = keyof typeof BTN_VARIANT

export function btn(variant: ButtonVariant = 'primary', extra = ''): string {
  return `${BTN_BASE} ${BTN_VARIANT[variant]} ${extra}`.trim()
}

/** Entrance used by cards and page blocks: a short fade + rise, driven by a parent <Stagger>. */
export const REVEAL: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.28, ease: EASE_OUT } },
}

/**
 * Staggers the entrance of <Reveal>/<Card> descendants. Keyed by route, so it doubles as the
 * page transition. Alerts are never wrapped in it: they render at full opacity immediately.
 */
export function Stagger({ children, className = '', layout }: { children: ReactNode; className?: string; layout?: 'position' }) {
  return (
    <motion.div
      className={className}
      layout={layout}
      initial="hidden"
      animate="show"
      variants={{ hidden: {}, show: { transition: { delayChildren: stagger(0.045) } } }}
    >
      {children}
    </motion.div>
  )
}

export function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <motion.div className={className} variants={REVEAL}>
      {children}
    </motion.div>
  )
}

/** Surface card. Takes part in a parent <Stagger>; renders statically elsewhere. */
export function Card({ children, className = '', as = 'section' }: { children: ReactNode; className?: string; as?: 'section' | 'div' }) {
  const Tag = as === 'div' ? motion.div : motion.section
  return (
    <Tag variants={REVEAL} className={`rounded-card border border-line/80 bg-surface p-4 shadow-card sm:p-5 ${className}`}>
      {children}
    </Tag>
  )
}

/** Small heading for a card: icon chip + title + optional right-hand slot. */
export function CardTitle({ icon: I, children, right }: { icon: LucideIcon; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex min-w-0 items-center gap-2.5 text-lg leading-snug font-bold">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary-soft to-ok-soft text-primary-ink ring-1 ring-primary/10">
          <I className="size-5" aria-hidden />
        </span>
        <span className="min-w-0">{children}</span>
      </h3>
      {right}
    </div>
  )
}

/** Page heading: fluid display type + optional subtitle. */
export function PageTitle({ children, subtitle, right }: { children: ReactNode; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <Reveal className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-display">{children}</h2>
        {subtitle && <p className="mt-1.5 text-muted">{subtitle}</p>}
      </div>
      {right}
    </Reveal>
  )
}

/** Illustrated page header: text over the sky, the picture on the right. */
export function SceneHeader({
  children,
  className = '',
  scene = 'inset-0',
  people = true,
}: {
  children: ReactNode
  className?: string
  /** placement of the picture inside the header */
  scene?: string
  people?: boolean
}) {
  return (
    <Reveal className={`relative isolate overflow-hidden rounded-card border border-line/60 bg-(--scene-sky-a) shadow-card ${className}`}>
      {people && <div className="absolute inset-x-0 bottom-0 -z-10 h-16 bg-(--scene-hill-c)" aria-hidden="true" />}
      <div className={`absolute -z-10 ${scene}`} aria-hidden="true">
        <Scene people={people} className="absolute inset-0 size-full" />
        <div className={`absolute inset-0 ${people ? 'scene-veil max-sm:hidden' : 'scene-veil max-sm:scene-veil-full'}`} />
      </div>
      {children}
    </Reveal>
  )
}

const PILL_TONE = {
  neutral: 'bg-sunken text-muted',
  primary: 'bg-primary-soft text-primary-ink',
  ok: 'bg-ok-soft text-ok-ink',
  warn: 'bg-warn-soft text-warn-ink',
  alert: 'bg-alert-soft text-alert-ink',
} as const

export type PillTone = keyof typeof PILL_TONE

export function Pill({ tone = 'neutral', children, className = '' }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 font-sans text-sm leading-normal font-semibold tracking-normal ${PILL_TONE[tone]} ${className}`}>
      {children}
    </span>
  )
}

/** Shimmering placeholder block while data loads. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />
}

/** Generic loading layout (kept for existing callers): the brand panel skeletons. */
export { CardsSkeleton as LoadingCards } from './brand/Loader'

/** Empty state: illustration (or an icon inside soft rings), title, text, optional action. */
export function EmptyState({
  icon: I,
  title,
  children,
  tone = 'primary',
  action,
  art,
}: {
  icon: LucideIcon
  art?: SpotName
  title: ReactNode
  children?: ReactNode
  tone?: 'primary' | 'ok'
  action?: ReactNode
}) {
  const ring = tone === 'ok' ? 'bg-ok-soft text-ok-ink' : 'bg-primary-soft text-primary-ink'
  return (
    <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      {art ? (
        <Spot name={art} className="mb-3 w-56 max-w-full" />
      ) : (
      <span className="relative mb-3 grid size-24 place-items-center" aria-hidden="true">
        <span className={`absolute inset-0 rounded-full opacity-40 ${ring}`} />
        <span className={`absolute inset-3 rounded-full opacity-70 ${ring}`} />
        <span className={`relative grid size-12 place-items-center rounded-full ${ring} ring-4 ring-surface`}>
          <I className="size-6" />
        </span>
      </span>
      )}
      <strong className="text-lg">{title}</strong>
      {children && <span className="max-w-md text-muted">{children}</span>}
      {action && <div className="mt-3">{action}</div>}
    </Card>
  )
}

/**
 * A number that tweens to its new value (formatted in the UI language).
 * Starts at the real value; with reduced motion it jumps straight to it.
 */
export function AnimatedNumber({
  value,
  format = fmtInt,
  className = '',
}: {
  value: number
  format?: (n: number) => string
  className?: string
}) {
  const reduce = useReducedMotionConfig()
  const { i18n } = useTranslation()
  const text = useMotionValue(format(value))
  const fmt = useRef(format)
  fmt.current = format
  const prev = useRef(value)

  useEffect(() => {
    const from = prev.current
    prev.current = value
    if (reduce || from === value) {
      text.set(fmt.current(value))
      return
    }
    const controls = animate(from, value, {
      duration: 0.6,
      ease: EASE_OUT,
      onUpdate: (v) => text.set(fmt.current(v)),
      onComplete: () => text.set(fmt.current(value)),
    })
    return () => {
      controls.stop()
      text.set(fmt.current(value))
    }
  }, [value, reduce, text, i18n.language])

  return <motion.span className={`tabular-nums ${className}`}>{text}</motion.span>
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-alert/30 bg-alert-soft p-4 text-alert-ink">
      <span className="font-semibold">{message}</span>
      {onRetry && (
        <button className={btn('secondary')} onClick={onRetry}>
          {t('common.retry')}
        </button>
      )}
    </div>
  )
}
