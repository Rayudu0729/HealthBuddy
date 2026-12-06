import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { LOCKUP, MARK } from './geometry'
import { Logo, LOGO_DRAW_SECONDS } from './Logo'

/**
 * Brand loaders. Every one animates only transform, opacity or stroke-dashoffset, and under
 * reduced motion swaps movement for a gentle opacity fade (or nothing). Visible text: none; the
 * accessible name is `app.loading`.
 */

const EASE_OUT = [0.22, 1, 0.36, 1] as const

// Splash halo sits exactly on the ring of the 128 px stacked logo (mark offset 6.67, ring r 16.5).
const SPLASH = 128
const S = SPLASH / LOCKUP.stacked.h
const HALO = { left: (6.67 + MARK.cx - 18) * S, top: (MARK.cy - 18) * S, width: 36 * S, height: 36 * S }

/**
 * App-start splash: the stacked logo draws in (ring → dot → pulse sweep), then a soft halo breathes
 * until auth / first data are ready, then the whole layer fades into the app.
 * Shown only while `show` is true (no minimum time) and never takes pointer events, so nothing under
 * it (an alert included) is ever blocked.
 */
export function AppSplash({ show }: { show: boolean }) {
  const { t } = useTranslation()
  const reduce = useReducedMotionConfig()
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="splash"
          role="status"
          aria-label={t('app.loading')}
          data-testid="app-splash"
          className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-canvas"
          exit={{ opacity: 0, transition: { duration: 0.32, ease: [0.4, 0, 1, 1] } }}
        >
          <div className="splash-glow" aria-hidden="true" />
          <motion.div className="relative grid place-items-center" exit={reduce ? undefined : { scale: 1.04, transition: { duration: 0.32, ease: EASE_OUT } }}>
            {!reduce && (
              <motion.span
                aria-hidden="true"
                className="absolute rounded-full border-2 border-brand-ring/45"
                style={HALO}
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: [0.8, 1.45], opacity: [0, 0.55, 0] }}
                transition={{ delay: LOGO_DRAW_SECONDS, duration: 2.2, ease: EASE_OUT, repeat: Infinity, repeatDelay: 0.4 }}
              />
            )}
            <Logo variant="stacked" size={SPLASH} animated />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Small page loader: a still ring with a ripple and a breathing dot (the mark, reduced). */
export function PageLoader({ className = '' }: { className?: string }) {
  const { t } = useTranslation()
  const reduce = useReducedMotionConfig()
  const loop = { repeat: Infinity, duration: 1.6 }
  return (
    <div role="status" aria-label={t('app.loading')} className={`grid place-items-center py-12 ${className}`} data-motion={reduce ? 'fade' : 'move'}>
      <span className="relative grid size-12 place-items-center" aria-hidden="true">
        <motion.span
          className="absolute inset-0 rounded-full border-2 border-brand-ring"
          animate={reduce ? { opacity: [0.15, 0.45, 0.15] } : { scale: [0.55, 1.2], opacity: [0.7, 0] }}
          transition={{ ...loop, ease: reduce ? 'easeInOut' : EASE_OUT }}
        />
        <span className="absolute inset-[7px] rounded-full border-[3px] border-brand-ring/35" />
        <motion.span
          className="size-3.5 rounded-full bg-brand-ring"
          animate={reduce ? undefined : { scale: [1, 0.78, 1] }}
          transition={{ ...loop, ease: 'easeInOut' }}
        />
      </span>
    </div>
  )
}

/**
 * Inline button spinner: a rotating ring segment over a faint track; inherits the text colour.
 * Decorative by default (the button text already says what is happening).
 */
export function Spinner({ className = 'size-5', label }: { className?: string; label?: string }) {
  const reduce = useReducedMotionConfig()
  return (
    <motion.svg
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-motion={reduce ? 'fade' : 'move'}
      animate={reduce ? { opacity: [1, 0.45, 1] } : { rotate: 360 }}
      transition={reduce ? { duration: 1.6, ease: 'easeInOut', repeat: Infinity } : { duration: 0.85, ease: 'linear', repeat: Infinity }}
    >
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.5" opacity="0.22" />
      <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </motion.svg>
  )
}

/** One brand-tinted shimmer block (see the `skeleton` utility in styles.css). */
export function Bone({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />
}

/** Ghost of the mark (ring + dot) in skeleton tone: the media slot of a loading card. */
function GhostMark({ className = 'size-12' }: { className?: string }) {
  return (
    <span className={`relative grid shrink-0 place-items-center rounded-full border-[3px] border-skeleton ${className}`} aria-hidden="true">
      <span className="size-1/3 rounded-full bg-skeleton" />
    </span>
  )
}

/** Card-shaped placeholder in brand tones. */
export function PanelSkeleton({ lines = 2, media = true, className = '' }: { lines?: number; media?: boolean; className?: string }) {
  return (
    <div className={`rounded-card border border-line/80 bg-surface p-5 shadow-card ${className}`} aria-hidden="true">
      {media && (
        <div className="mb-5 flex items-center gap-3">
          <GhostMark />
          <div className="flex flex-1 flex-col gap-2">
            <Bone className="h-4 w-2/3" />
            <Bone className="h-3.5 w-1/3" />
          </div>
        </div>
      )}
      <div className="flex flex-col gap-2">
        {Array.from({ length: lines }, (_, i) => (
          <Bone key={i} className={`h-3.5 ${i === lines - 1 ? 'w-4/5' : 'w-full'}`} />
        ))}
      </div>
    </div>
  )
}

/** Card-title placeholder: icon chip + title bar, matching CardTitle. */
export function TitleBone() {
  return (
    <div className="mb-4 flex items-center gap-2.5" aria-hidden="true">
      <Bone className="size-9 rounded-full" />
      <Bone className="h-4.5 w-32" />
    </div>
  )
}

/** List-page loading layout: an optional heading bar and a grid of panel skeletons. */
export function CardsSkeleton({ count = 3, heading = true }: { count?: number; heading?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4" role="status" aria-label={t('app.loading')} data-testid="cards-skeleton">
      {heading && <Bone className="h-9 w-56 max-w-full" />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: count }, (_, i) => (
          <PanelSkeleton key={i} />
        ))}
      </div>
    </div>
  )
}
