import { motion, useReducedMotionConfig, type Transition } from 'motion/react'
import { useId } from 'react'
import { LOCKUP, MARK, MARK_SMALL, WORD } from './geometry'

export type LogoVariant = 'icon' | 'horizontal' | 'stacked' | 'wordmark'
/** brand: teal + gold (swaps in dark mode via CSS tokens) · mono: currentColor · reverse: white + gold, for teal / dark fills */
export type LogoTone = 'brand' | 'mono' | 'reverse'

const TONES: Record<LogoTone, { ring: string; dot: string; pulse: string; word: string; tittle: string }> = {
  brand: {
    ring: 'var(--color-brand-ring)',
    dot: 'var(--color-brand-dot)',
    pulse: 'var(--color-brand-pulse)',
    word: 'var(--color-brand-word)',
    tittle: 'var(--color-brand-pulse)',
  },
  mono: { ring: 'currentColor', dot: 'currentColor', pulse: 'currentColor', word: 'currentColor', tittle: 'currentColor' },
  reverse: { ring: '#ffffff', dot: '#ffffff', pulse: 'var(--color-gold-300)', word: '#ffffff', tittle: 'var(--color-gold-300)' },
}

/**
 * Draw-in sequence (premium: no overshoot, decelerating curves, ~1.4 s):
 * ring strokes round from the gap → dot settles → pulse sweeps out once → wordmark rises in.
 * Only stroke-dashoffset (pathLength), opacity and transform are animated.
 */
const EASE_DRAW = [0.65, 0, 0.35, 1] as const
const EASE_OUT = [0.22, 1, 0.36, 1] as const
export const LOGO_DRAW_SECONDS = 1.45
const T: Record<'ring' | 'dot' | 'pulse' | 'word', Transition> = {
  ring: { pathLength: { duration: 0.9, ease: EASE_DRAW }, opacity: { duration: 0.15 } },
  dot: { delay: 0.38, duration: 0.55, ease: EASE_OUT },
  pulse: { pathLength: { delay: 0.78, duration: 0.6, ease: EASE_OUT }, opacity: { delay: 0.78, duration: 0.1 } },
  word: { delay: 0.92, duration: 0.5, ease: EASE_OUT },
}

function Mark({ tone, small, animate, transform }: { tone: LogoTone; small: boolean; animate: boolean; transform?: string }) {
  const c = TONES[tone]
  const g = small ? { ...MARK, ...MARK_SMALL } : MARK
  const draw = (k: 'ring' | 'pulse') =>
    animate ? { initial: { pathLength: 0, opacity: 0 }, animate: { pathLength: 1, opacity: 1 }, transition: T[k] } : {}
  return (
    <g transform={transform}>
      <motion.path d={g.ring} fill="none" stroke={c.ring} strokeWidth={g.ringW} strokeLinecap="round" {...draw('ring')} />
      <motion.path d={g.pulse} fill="none" stroke={c.pulse} strokeWidth={g.pulseW} strokeLinecap="round" strokeLinejoin="round" {...draw('pulse')} />
      <motion.circle
        cx={g.cx}
        cy={g.cy}
        r={g.dotR}
        fill={c.dot}
        style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
        {...(animate ? { initial: { scale: 0.4, opacity: 0 }, animate: { scale: 1, opacity: 1 }, transition: T.dot } : {})}
      />
    </g>
  )
}

function Word({ tone, transform, animate }: { tone: LogoTone; transform: string; animate: boolean }) {
  const c = TONES[tone]
  return (
    <motion.g
      {...(animate ? { initial: { opacity: 0, y: 3 }, animate: { opacity: 1, y: 0 }, transition: T.word } : {})}
    >
      <g transform={transform}>
        <path d={WORD.body} fill={c.word} />
        <path d={WORD.tittle} fill={c.tittle} />
      </g>
    </motion.g>
  )
}

export interface LogoProps {
  variant?: LogoVariant
  /** Height in px (the icon is square). */
  size?: number
  tone?: LogoTone
  /** Play the draw-in once on mount. Static under reduced motion. */
  animated?: boolean
  /** Accessible name; omit when a visible "Bindu" label sits next to the logo (then it is decorative). */
  title?: string
  className?: string
}

/** The Bindu logo: dot + pulse ring mark, with the Fraunces wordmark in horizontal / stacked lockups. */
export function Logo({ variant = 'icon', size = 36, tone = 'brand', animated = false, title, className = '' }: LogoProps) {
  const reduce = useReducedMotionConfig()
  const animate = animated && !reduce
  const titleId = useId()
  const box = variant === 'icon' ? { w: 48, h: 48 } : LOCKUP[variant]
  // Optical size: below 25 px the heavier small-size drawing keeps the ring and pulse legible.
  const small = variant === 'icon' && size <= 24
  return (
    <svg
      viewBox={`0 0 ${box.w} ${box.h}`}
      height={size}
      width={(size * box.w) / box.h}
      className={`shrink-0 overflow-visible ${className}`}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-labelledby={title ? titleId : undefined}
      data-animated={animate ? 'true' : 'false'}
      focusable="false"
    >
      {title && <title id={titleId}>{title}</title>}
      {variant === 'icon' && <Mark tone={tone} small={small} animate={animate} />}
      {variant === 'horizontal' && (
        <>
          <Mark tone={tone} small={false} animate={animate} />
          <Word tone={tone} transform={LOCKUP.horizontal.word} animate={animate} />
        </>
      )}
      {variant === 'stacked' && (
        <>
          <Mark tone={tone} small={false} animate={animate} transform={LOCKUP.stacked.mark} />
          <Word tone={tone} transform={LOCKUP.stacked.word} animate={animate} />
        </>
      )}
      {variant === 'wordmark' && <Word tone={tone} transform={LOCKUP.wordmark.word} animate={animate} />}
    </svg>
  )
}
