import { Bell, House, Settings, Watch, type LucideIcon } from 'lucide-react'
import { LayoutGroup, motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useLive } from '../live'
import { computeStatus } from '../lib/time'
import { useNow } from '../lib/useNow'
import type { Alert, Device } from '../types'
import { StatusDot } from './StatusBadge'
import { Logo } from './brand/Logo'
import { SPRING } from './ui'

/** Open alerts for a device; falls back to the device summary until alerts are loaded. */
export function openAlertCount(d: Device, alerts: Alert[]): number {
  const mine = alerts.filter((a) => a.device_id === d.id)
  return mine.length > 0 ? mine.filter((a) => a.state === 'open').length : d.open_alerts
}

export const devicePath = (id: string) => `/devices/${encodeURIComponent(id)}`

function CountBadge({ n, className = '' }: { n: number; className?: string }) {
  const { t } = useTranslation()
  if (n <= 0) return null
  return (
    <motion.span
      key={n}
      initial={{ scale: 0.6 }}
      animate={{ scale: 1 }}
      transition={SPRING}
      className={`grid h-6 min-w-6 place-items-center rounded-full bg-alert px-1.5 text-sm leading-none font-bold text-on-alert shadow-sm shadow-alert/30 ${className}`}
    >
      {n}
      <span className="sr-only"> {t('nav.open')}</span>
    </motion.span>
  )
}

const NAV: { to: string; label: string; icon: LucideIcon; end?: boolean }[] = [
  { to: '/', label: 'nav.home', icon: House, end: true },
  { to: '/alerts', label: 'nav.alerts', icon: Bell },
  { to: '/settings', label: 'nav.settings', icon: Settings },
]

/** Sliding highlight behind the active sidebar item (shared layoutId across both lists), with the gold brand tick. */
function SideIndicator() {
  return (
    <motion.span
      layoutId="side-indicator"
      transition={SPRING}
      className="absolute inset-0 -z-10 rounded-2xl bg-primary shadow-sm shadow-primary/25"
      aria-hidden="true"
    >
      <span className="absolute top-1/2 left-1.5 h-5 w-[3px] -translate-y-1/2 rounded-full bg-gold-300" />
    </motion.span>
  )
}

/** Desktop (lg+) left sidebar: logo, nav and the caregiver's watches. */
export function Sidebar() {
  const { t } = useTranslation()
  const { devices, alerts } = useLive()
  const now = useNow()
  const totalOpen = devices.reduce((n, d) => n + openAlertCount(d, alerts), 0)
  const item = ({ isActive }: { isActive: boolean }) =>
    `relative isolate flex min-h-12 items-center gap-3 rounded-2xl px-4 font-semibold transition-transform duration-150 active:scale-[0.98] ${
      isActive ? 'text-on-primary' : 'text-muted hover:bg-sunken/70 hover:text-ink'
    }`
  return (
    <aside className="glass sticky top-0 hidden h-dvh w-72 shrink-0 flex-col border-r border-line/70 lg:flex">
      <Link to="/" className="flex flex-col items-start gap-1.5 rounded-xl px-6 py-6">
        <Logo variant="horizontal" size={38} title="Bindu" />
        <span className="pl-0.5 text-sm text-muted">{t('app.caregiver')}</span>
      </Link>
      <LayoutGroup id="sidebar">
        <nav aria-label={t('nav.main')} className="flex flex-col gap-1 px-3">
          {NAV.map(({ to, label, icon: I, end }) => (
            <NavLink key={to} to={to} end={end} className={item}>
              {({ isActive }) => (
                <>
                  {isActive && <SideIndicator />}
                  <I className="size-5" aria-hidden />
                  <span className="flex-1">{t(label)}</span>
                  {to === '/alerts' && <CountBadge n={totalOpen} />}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="mt-8 px-6 text-sm font-bold tracking-wider text-muted uppercase">{t('nav.watches')}</div>
        <nav aria-label={t('nav.watches')} className="mt-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 pb-4">
          {devices.length === 0 && <p className="px-3 text-muted">{t('nav.noWatches')}</p>}
          {devices.map((d) => {
            const status = computeStatus(d.last_seen, now)
            return (
              <NavLink key={d.id} to={devicePath(d.id)} className={(s) => `${item(s)} py-1.5`}>
                {({ isActive }) => (
                  <>
                    {isActive && <SideIndicator />}
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sunken text-ink">
                      <Watch className="size-5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${isActive ? '' : 'text-ink'}`}>{d.name || d.id}</span>
                      <span className="flex items-center gap-1.5 text-sm font-normal">
                        <span className={isActive ? 'grid rounded-full bg-white p-0.5' : 'grid'}>
                          <StatusDot status={status} />
                        </span>
                        {t(`status.${status}`)}
                      </span>
                    </span>
                    <CountBadge n={openAlertCount(d, alerts)} />
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>
      </LayoutGroup>
      <p className="border-t border-line/70 px-6 py-4 text-sm text-muted">{t('app.disclaimer')}</p>
    </aside>
  )
}

/** Phone / tablet (< lg) bottom tab bar. "Watch" opens the current or first watch. */
export function TabBar() {
  const { t } = useTranslation()
  const { devices, alerts } = useLive()
  const { pathname } = useLocation()
  const totalOpen = devices.reduce((n, d) => n + openAlertCount(d, alerts), 0)
  const watchTo = pathname.startsWith('/devices/') ? pathname : devices[0] ? devicePath(devices[0].id) : '/'
  const tabs: { id: string; to: string; label: string; icon: LucideIcon; end?: boolean; active?: boolean; badge?: number }[] = [
    { id: 'home', to: '/', label: t('nav.home'), icon: House, end: true },
    { id: 'alerts', to: '/alerts', label: t('nav.alerts'), icon: Bell, badge: totalOpen },
    { id: 'watch', to: watchTo, label: t('nav.watch'), icon: Watch, active: pathname.startsWith('/devices/') },
    { id: 'settings', to: '/settings', label: t('nav.settings'), icon: Settings },
  ]
  return (
    <nav aria-label={t('nav.main')} className="glass pb-safe fixed inset-x-0 bottom-0 z-20 border-t border-line/70 lg:hidden">
      <LayoutGroup id="tabbar">
        <ul className="mx-auto grid max-w-xl grid-cols-4">
          {tabs.map(({ id, to, label, icon: I, end, active, badge }) => (
            <li key={id} className="min-w-0">
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex min-h-16 flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-center text-[0.8125rem] leading-tight font-semibold transition-transform duration-150 active:scale-95 ${
                    (active ?? isActive) ? 'text-primary-ink' : 'text-muted'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className="relative grid h-8 w-14 place-items-center">
                      {(active ?? isActive) && (
                        <motion.span layoutId="tab-indicator" transition={SPRING} className="absolute inset-0 rounded-full bg-primary shadow-sm shadow-primary/30" aria-hidden="true" />
                      )}
                      <I className={`relative size-6 ${(active ?? isActive) ? 'text-on-primary' : ''}`} aria-hidden />
                      {badge ? <CountBadge n={badge} className="absolute -top-1 right-0 h-5 min-w-5 text-xs" /> : null}
                    </span>
                    <span className="max-w-full [overflow-wrap:anywhere]">{label}</span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </LayoutGroup>
    </nav>
  )
}
