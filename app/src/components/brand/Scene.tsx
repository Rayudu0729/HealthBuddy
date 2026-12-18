import type { ReactNode } from 'react'
import { MARK } from './geometry'

/**
 * Bindu's own illustrations, drawn in code so they follow the theme (dawn in light mode, night in dark mode)
 * through the --scene-* tokens in styles.css. All are decorative.
 */

const PALM_LEAVES = ['M0 0C-28-30-66-30-92-6C-60-14-28-8 0 0', 'M0 0C28-30 66-30 92-6C60-14 28-8 0 0', 'M0 0C-18-44-52-62-82-52C-46-42-20-24 0 0', 'M0 0C18-44 52-62 82-52C46-42 20-24 0 0', 'M0 0C-10-30-8-58 10-78C14-48 10-24 0 0', 'M0 0C-30-12-62 4-74 34C-50 10-26 2 0 0', 'M0 0C30-12 62 4 74 34C50 10 26 2 0 0']

function Palm({ x, y, s = 1, h = 190 }: { x: number; y: number; s?: number; h?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d={`M-9 0C-4 ${-h * 0.4} 4 ${-h * 0.7} 12 ${-h}h9C16 ${-h * 0.6} 10 ${-h * 0.3} 9 0Z`} fill="var(--scene-trunk)" />
      <g transform={`translate(16 ${-h})`} fill="var(--scene-leaf)">
        {PALM_LEAVES.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </g>
  )
}

function Cloud({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return <path transform={`translate(${x} ${y}) scale(${s})`} d="M0 0h150a24 24 0 0 0-8-46a38 38 0 0 0-70-14a30 30 0 0 0-50 18A22 22 0 0 0 0 0Z" fill="var(--scene-cloud)" />
}

/** An older woman with a stick and the Bindu watch, walking with a family member. Feet at y = 0. */
function Walkers() {
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="46" cy="2" rx="104" ry="8" fill="var(--scene-shade)" />
      {/* family member */}
      <path d="M74-4L78-74M100-4L96-74" stroke="var(--scene-trouser)" strokeWidth="15" fill="none" />
      <path d="M66-2h14M94-2h14" stroke="var(--scene-trunk)" strokeWidth="8" />
      <path d="M62-62C62-104 64-136 74-146C82-152 94-152 102-146C112-134 114-102 114-62Z" fill="var(--scene-kurta)" />
      <path d="M104-138C118-118 122-100 120-76" stroke="var(--scene-kurta)" strokeWidth="13" fill="none" />
      <circle cx="120" cy="-72" r="7" fill="var(--scene-skin)" />
      <path d="M82-156h12v14h-12Z" fill="var(--scene-skin)" />
      <circle cx="87" cy="-170" r="18" fill="var(--scene-skin)" />
      <path d="M68-172C66-194 84-198 96-193C106-189 108-178 105-168C100-180 86-182 78-180C74-178 72-174 68-172Z" fill="var(--scene-hair)" />
      {/* older woman: sari with a teal border */}
      <path d="M-28 0C-32-40-28-74-20-100C-16-122-4-130 8-128C24-126 30-108 32-84C34-54 38-24 40 0Z" fill="var(--scene-sari)" />
      <path d="M-28 0h68l-1.5-10h-66.5Z" fill="var(--scene-kurta)" />
      <path d="M-14-118C4-104 20-72 34-44" stroke="var(--scene-kurta)" strokeWidth="6" fill="none" />
      <path d="M0-138h11v13h-11Z" fill="var(--scene-skin)" />
      <circle cx="4" cy="-150" r="17" fill="var(--scene-skin)" />
      <circle cx="23" cy="-154" r="9" fill="var(--scene-silver)" />
      <path d="M-11-156C-10-174 10-176 19-165C24-158 22-148 19-142C17-154 4-160-11-156Z" fill="var(--scene-silver)" />
      {/* held arm */}
      <path d="M70-128C56-104 44-96 30-92" stroke="var(--scene-kurta)" strokeWidth="13" fill="none" />
      <circle cx="28" cy="-92" r="7" fill="var(--scene-skin)" />
      {/* stick arm with the watch */}
      <path d="M-10-112C-24-98-34-88-44-80" stroke="var(--scene-sari)" strokeWidth="13" fill="none" />
      <path d="M-40-84L-50-76" stroke="var(--scene-skin)" strokeWidth="10" />
      <path d="M-55-76C-56-84-48-86-48-78L-58 0" stroke="var(--scene-trunk)" strokeWidth="5" fill="none" />
      <circle cx="-41" cy="-84" r="13" fill="none" stroke="var(--color-gold-400)" strokeWidth="2" opacity="0.8" />
      <circle cx="-41" cy="-84" r="20" fill="none" stroke="var(--color-gold-400)" strokeWidth="1.5" opacity="0.45" />
      <circle cx="-41" cy="-84" r="7" fill="var(--color-teal-700)" stroke="var(--color-gold-300)" strokeWidth="2" />
    </g>
  )
}

function House() {
  return (
    <g>
      <path d="M0 0v-128h236V0Z" fill="var(--scene-wall)" />
      <path d="M-22-124L52-196h132l74 72Z" fill="var(--scene-roof)" />
      <path d="M-22-124h280v9h-280Z" fill="var(--scene-trunk)" opacity="0.45" />
      <path d="M96 0v-72a24 24 0 0 1 48 0V0Z" fill="var(--scene-door)" />
      <circle cx="134" cy="-36" r="3.5" fill="var(--color-gold-300)" />
      {[28, 168].map((x) => (
        <g key={x}>
          <rect x={x} y="-92" width="42" height="46" rx="6" fill="var(--scene-window)" />
          <path d={`M${x + 21}-92v46M${x}-69h42`} stroke="var(--scene-wall)" strokeWidth="4" />
        </g>
      ))}
      {/* door garland */}
      <path d="M90-104Q105-92 120-104Q135-92 150-104" stroke="var(--color-gold-400)" strokeWidth="6" strokeDasharray="1 8" strokeLinecap="round" fill="none" />
      <path d="M-8 0h252v8h-252Z" fill="var(--scene-trunk)" opacity="0.5" />
    </g>
  )
}

const STARS = [[90, 80], [210, 150], [330, 60], [470, 120], [610, 50], [700, 170], [820, 90], [960, 46], [1050, 140], [1400, 70], [1500, 150], [1330, 40], [560, 210], [150, 230]]

/** Landscape with the sun (or moon) as the Bindu dot and rings. The right side carries the picture, the left stays calm for text. */
export function Scene({ className = '', people = true }: { className?: string; people?: boolean }) {
  return (
    <svg className={`pointer-events-none ${className}`} viewBox="0 0 1600 600" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="scene-sky" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--scene-sky-a)" />
          <stop offset="0.75" stopColor="var(--scene-sky-b)" />
        </linearGradient>
      </defs>
      <rect width="1600" height="600" fill="url(#scene-sky)" />
      <g fill="var(--scene-star)">
        {STARS.map(([x, y], i) => (
          <circle key={x} cx={x} cy={y} r={i % 3 ? 1.8 : 2.8} />
        ))}
      </g>
      <g transform="translate(1180 250)" fill="var(--scene-sun)">
        <circle r="150" opacity="0.14" />
        <circle r="100" opacity="0.22" />
        <circle r="54" />
      </g>
      <Cloud x={960} y={170} s={0.8} />
      <Cloud x={1370} y={130} />
      <Cloud x={360} y={300} s={0.7} />
      <path d="M0 420C180 340 330 350 500 400S820 330 1010 372S1370 320 1600 384V600H0Z" fill="var(--scene-hill-a)" />
      <path d="M0 470C210 410 420 440 640 462S1040 400 1240 436S1480 420 1600 440V600H0Z" fill="var(--scene-hill-b)" />
      <Palm x={1290} y={478} s={0.9} />
      <g transform="translate(1325 486)">
        <House />
      </g>
      <Palm x={1588} y={500} s={1.1} />
      <path d="M0 532C260 480 520 520 800 510S1330 470 1600 494V600H0Z" fill="var(--scene-hill-c)" />
      <path d="M1430 494C1380 520 1180 520 1060 600H1290C1330 550 1450 530 1478 492Z" fill="var(--scene-path)" />
      <g fill="var(--color-gold-400)">
        {[[870, 548], [905, 566], [940, 544], [1392, 566], [1430, 552], [1476, 572], [1530, 550]].map(([x, y]) => (
          <g key={x}>
            <path d={`M${x} ${y}v16`} stroke="var(--scene-leaf)" strokeWidth="3" />
            <circle cx={x} cy={y} r="6" />
          </g>
        ))}
      </g>
      {people && (
        <g transform="translate(1130 566)">
          <Walkers />
        </g>
      )}
    </svg>
  )
}

/** The watch itself. `face` draws on a 64 x 64 screen. */
function WatchBody({ children }: { children?: ReactNode }) {
  return (
    <g>
      <path d="M-25-40L-19-82h38l6 42ZM-25 40l6 42h38l6-42Z" fill="var(--scene-strap)" />
      <path d="M-9-66h18M-9-57h18M-9 57h18M-9 66h18" stroke="var(--scene-sky-a)" strokeOpacity="0.35" strokeWidth="3" strokeLinecap="round" />
      <rect x="41" y="-13" width="8" height="26" rx="4" fill="var(--color-gold-400)" />
      <rect x="-44" y="-44" width="88" height="88" rx="27" fill="var(--color-gold-300)" />
      <rect x="-39" y="-39" width="78" height="78" rx="23" fill="var(--color-teal-900)" />
      {children ?? (
        <g transform="translate(-31 -32) scale(1.333)" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={MARK.ring} stroke="#ffffff" strokeWidth={MARK.ringW} />
          <path d={MARK.pulse} stroke="var(--color-gold-300)" strokeWidth={MARK.pulseW} />
          <circle cx={MARK.cx} cy={MARK.cy} r={MARK.dotR} fill="#ffffff" />
        </g>
      )}
    </g>
  )
}

export function WatchArt({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="-60 -86 120 172" aria-hidden="true">
      <WatchBody />
    </svg>
  )
}

export type SpotName = 'welcome' | 'alerts' | 'status' | 'voice' | 'settings' | 'calm' | 'watch'

const STROKE = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function SpotArt({ name }: { name: SpotName }) {
  switch (name) {
    case 'welcome': // a greeting in several scripts
      return (
        <>
          <path d="M-96-50h84a14 14 0 0 1 14 14v34a14 14 0 0 1-14 14h-52l-18 18v-18h-14a14 14 0 0 1-14-14v-34a14 14 0 0 1 14-14Z" fill="var(--color-primary)" />
          <path d="M28-18h68a14 14 0 0 1 14 14v32a14 14 0 0 1-14 14h-10v18l-18-18H28A14 14 0 0 1 14 28V-4a14 14 0 0 1 14-14Z" fill="var(--color-gold-300)" />
          <text x="-54" y="-9" textAnchor="middle" fontSize="27" fontWeight="700" fill="var(--color-on-primary)">
            अ Aa
          </text>
          <text x="62" y="22" textAnchor="middle" fontSize="27" fontWeight="700" fill="var(--color-teal-900)">
            తె த
          </text>
        </>
      )
    case 'alerts': // watch raising an alert on the phone
      return (
        <>
          <g transform="translate(-62 4) scale(0.8)">
            <WatchBody />
          </g>
          <path d="M-12-18Q6-32 24-18M-12 0Q6-14 24 0" stroke="var(--color-gold)" strokeWidth="5" {...STROKE} />
          <rect x="38" y="-62" width="66" height="122" rx="14" fill="var(--color-teal-900)" />
          <rect x="43" y="-57" width="56" height="112" rx="10" fill="var(--color-surface)" />
          <rect x="48" y="-46" width="46" height="40" rx="8" fill="var(--color-alert)" />
          <path d="M71-38v14M71-16v.5" stroke="#fff" strokeWidth="5" {...STROKE} />
          <path d="M50 8h42M50 20h30" stroke="var(--color-line)" strokeWidth="6" {...STROKE} />
        </>
      )
    case 'status':
      return (
        <>
          <WatchBody />
          <g fill="var(--color-surface)" stroke="var(--color-line)" strokeWidth="2">
            <circle cx="-88" cy="-22" r="25" />
            <circle cx="90" cy="24" r="25" />
          </g>
          <path d="M-88-10C-108-24-98-38-88-29C-78-38-68-24-88-10Z" fill="var(--color-primary)" />
          <rect x="77" y="16" width="23" height="16" rx="4" stroke="var(--color-primary)" strokeWidth="3.5" fill="none" />
          <path d="M83 21v6M89 21v6M104 21v6" stroke="var(--color-primary)" strokeWidth="3.5" {...STROKE} />
        </>
      )
    case 'voice':
      return (
        <>
          <rect x="-76" y="-62" width="66" height="122" rx="14" fill="var(--color-teal-900)" />
          <rect x="-71" y="-57" width="56" height="112" rx="10" fill="var(--color-surface)" />
          <path d="M-60-6h10l14-12v36l-14-12h-10Z" fill="var(--color-primary)" />
          <path d="M14-18Q26 0 14 18M34-32Q54 0 34 32M54-46Q82 0 54 46" stroke="var(--color-gold)" strokeWidth="6" {...STROKE} />
        </>
      )
    case 'settings': // the circle of care around the watch
      return (
        <>
          <circle r="76" stroke="var(--color-gold)" strokeWidth="3" strokeDasharray="2 11" {...STROKE} />
          <g transform="scale(0.7)">
            <WatchBody />
          </g>
          {[[-74, -18, 'var(--color-primary)'], [74, -18, 'var(--color-gold-400)'], [52, 54, 'var(--color-teal-500)'], [-52, 54, 'var(--scene-roof)']].map(([x, y, c]) => (
            <g key={`${x}`} transform={`translate(${x} ${y})`}>
              <circle r="19" fill="var(--color-surface)" stroke="var(--color-line)" strokeWidth="2" />
              <circle cy="-5" r="6" fill={c as string} />
              <path d="M-11 11a11 11 0 0 1 22 0Z" fill={c as string} />
            </g>
          ))}
        </>
      )
    case 'calm': // sun over still water: nothing open
      return (
        <>
          <circle cy="-6" r="62" fill="var(--scene-sun)" opacity="0.18" />
          <circle cy="-6" r="36" fill="var(--scene-sun)" />
          <path d="M-100 10C-60-8-30 14 0 10S66-4 100 10V24H-100Z" fill="var(--scene-hill-b)" />
          <path d="M-100 22C-60 8-30 28 0 24S66 12 100 22V36H-100Z" fill="var(--scene-hill-c)" />
          <path d="M-58 48h52M10 48h48M-30 61h60" stroke="var(--color-primary)" strokeOpacity="0.5" strokeWidth="5" {...STROKE} />
        </>
      )
    case 'watch':
      return (
        <>
          <WatchBody />
          <circle cx="66" cy="44" r="18" fill="var(--color-primary)" stroke="var(--color-surface)" strokeWidth="4" />
          <path d="M66 36v16M58 44h16" stroke="var(--color-on-primary)" strokeWidth="4" {...STROKE} />
        </>
      )
  }
}

/** Small illustration for onboarding steps and empty states. */
export function Spot({ name, className = '' }: { name: SpotName; className?: string }) {
  return (
    <svg className={className} viewBox="-130 -90 260 180" aria-hidden="true">
      <ellipse rx="122" ry="82" fill="var(--color-primary-soft)" opacity="0.6" />
      <SpotArt name={name} />
    </svg>
  )
}
