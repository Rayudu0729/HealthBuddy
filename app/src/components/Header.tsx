import { LogOut } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth'
import { ConnectionIndicator } from './ConnectionIndicator'
import { Logo } from './brand/Logo'
import { btn } from './ui'

function initials(s: string): string {
  const parts = s.split(/[\s@.]+/).filter(Boolean)
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts[1]?.[0] ?? '').toUpperCase()
}

/** Glass top bar. Phone: app bar with logo + live status. Desktop: live status, user and log out. */
export function Header() {
  const { t } = useTranslation()
  const { caregiver, logout } = useAuth()
  const who = caregiver?.name ?? caregiver?.email ?? ''
  return (
    <header className="glass pt-safe sticky top-0 z-20 border-b border-line/70">
      <div className="px-safe flex min-h-16 items-center justify-between gap-3 lg:px-8">
        <Link to="/" className="flex min-h-11 items-center rounded-lg lg:hidden">
          <Logo variant="horizontal" size={32} title="Bindu" />
        </Link>
        <p className="hidden text-muted lg:block">{t('app.dashboard')}</p>
        <div className="flex items-center gap-2 sm:gap-4">
          <ConnectionIndicator />
          <span className="hidden items-center gap-2.5 lg:flex">
            <span
              className="grid size-10 place-items-center rounded-full bg-gradient-to-br from-primary to-ok text-sm font-bold text-on-primary shadow-sm"
              aria-hidden="true"
            >
              {initials(who)}
            </span>
            <span className="max-w-48 truncate font-semibold">{who}</span>
          </span>
          <button className={btn('secondary', 'max-lg:hidden')} onClick={() => void logout()}>
            <LogOut className="size-5" aria-hidden />
            {t('common.logout')}
          </button>
        </div>
      </div>
    </header>
  )
}
