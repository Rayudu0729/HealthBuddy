import { ChevronRight, Clock, Plus, Watch } from 'lucide-react'
import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { useCall } from '../call'
import { AlertBanner, AlertStack, isCritical } from '../components/AlertBanner'
import { Battery } from '../components/Battery'
import { devicePath, openAlertCount } from '../components/Nav'
import { StatusBadge } from '../components/StatusBadge'
import { currentWorn, LastEvent, WornPill } from '../components/WearStatus'
import { CardsSkeleton } from '../components/brand/Loader'
import { btn, EmptyState, ErrorNote, PageTitle, Pill, REVEAL } from '../components/ui'
import { useLive } from '../live'
import { computeStatus, timeAgo } from '../lib/time'
import { useNow } from '../lib/useNow'

export default function DeviceList() {
  const { t } = useTranslation()
  const { devices, alerts, loaded, error, refresh, upsertAlert } = useLive()
  const call = useCall()
  const navigate = useNavigate()
  const now = useNow()
  const callBusy = call.status !== 'idle' && call.status !== 'ended'
  // A wearer login sees its own watch only: no add, no acknowledge / call banners.
  const wearer = useAuth().caregiver?.role === 'wearer'
  // Emergencies across all watches go first, newest on top.
  const critical = wearer ? [] : alerts
    .filter((a) => a.state === 'open' && isCritical(a))
    .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))
  const addWatch = wearer ? undefined : (
    <Link to="/watches/add" className={btn('primary')}>
      <Plus className="size-5" aria-hidden />
      {t('pair.add')}
    </Link>
  )
  const nameOf = (id: string) => devices.find((d) => d.id === id)?.name || id

  return (
    <section className="relative flex flex-col gap-4 sm:gap-5">
      <AlertStack items={critical}>
        {(a) => (
          <AlertBanner
            alert={a}
            deviceName={nameOf(a.device_id)}
            onAcknowledged={upsertAlert}
            callBusy={callBusy}
            onCall={() => {
              void call.start(a.device_id)
              navigate(devicePath(a.device_id))
            }}
          />
        )}
      </AlertStack>
      <motion.div layout="position" className="flex flex-col gap-4 sm:gap-5">
        <PageTitle subtitle={t('devices.subtitle')} right={addWatch}>{t('devices.title')}</PageTitle>
        {error && <ErrorNote message={error} onRetry={() => void refresh()} />}
        {!loaded && !error && <CardsSkeleton heading={false} />}
        {loaded && !error && devices.length === 0 && (
          <EmptyState icon={Watch} title={t('devices.empty')} action={addWatch}>
            {t('devices.emptyHelp')}
          </EmptyState>
        )}
        <ul className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
          {devices.map((d) => {
            const open = openAlertCount(d, alerts)
            return (
              <motion.li key={d.id} variants={REVEAL}>
                <Link
                  to={devicePath(d.id)}
                  className={`lift group flex h-full flex-col gap-4 rounded-card border bg-surface p-5 shadow-card active:scale-[0.99] ${
                    open > 0 ? 'border-alert/60' : 'border-line/80 hover:border-primary/50'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary-soft to-ok-soft text-primary-ink ring-1 ring-primary/10">
                      <Watch className="size-6" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <strong className="block truncate font-display text-2xl leading-tight font-semibold">{d.name || d.id}</strong>
                      <div className="truncate text-sm text-muted">{d.id}</div>
                    </div>
                    <ChevronRight className="size-6 shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={computeStatus(d.last_seen, now)} />
                    <WornPill worn={currentWorn(d, now)} />
                    {open > 0 && <Pill tone="alert">{t('devices.openAlerts', { count: open })}</Pill>}
                  </div>
                  <LastEvent event={d.last_event} now={now} />
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line/80 pt-3">
                    <span className="inline-flex items-center gap-1.5 text-muted">
                      <Clock className="size-4 shrink-0" aria-hidden />
                      {t('common.lastUpdate', { ago: timeAgo(d.last_seen, now) })}
                    </span>
                    <Battery percent={d.battery ?? null} />
                  </div>
                </Link>
              </motion.li>
            )
          })}
        </ul>
      </motion.div>
    </section>
  )
}
