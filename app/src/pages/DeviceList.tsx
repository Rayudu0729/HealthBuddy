import { BatteryMedium, BellRing, ChevronRight, Clock, Droplets, HeartPulse, Plus, ShieldCheck, Watch, Wifi, type LucideIcon } from 'lucide-react'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { useCall } from '../call'
import { AlertBanner, AlertStack, isCritical } from '../components/AlertBanner'
import { LOW_BATTERY } from '../components/Battery'
import { devicePath, openAlertCount } from '../components/Nav'
import { StatusBadge } from '../components/StatusBadge'
import { currentWorn, LastEvent, WornPill } from '../components/WearStatus'
import { Bone, CardsSkeleton } from '../components/brand/Loader'
import { PeopleStrip } from '../components/brand/People'
import { WatchArt } from '../components/brand/Scene'
import { btn, EmptyState, ErrorNote, Pill, REVEAL } from '../components/ui'
import { useLive } from '../live'
import { computeStatus, fmtInt, fmtPercent, timeAgo } from '../lib/time'
import { useNow } from '../lib/useNow'

/** One cell of a segmented row: label on top, value below. */
function Stat({ icon: I, label, value, unit, alert = false, big = false }: { icon: LucideIcon; label: string; value: ReactNode; unit?: string; alert?: boolean; big?: boolean }) {
  return (
    <div className={`min-w-0 bg-surface ${big ? 'px-3.5 py-3.5 sm:px-5 sm:py-4' : 'px-2.5 py-3 sm:px-3'} ${alert ? 'text-alert-ink' : ''}`}>
      <dt className={`flex gap-1.5 leading-tight ${big ? 'text-sm max-sm:flex-col' : 'flex-col text-[0.8125rem] sm:text-sm'} ${alert ? '' : 'text-muted'}`}>
        <I className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </dt>
      <dd className={`mt-1 font-display leading-tight font-semibold tabular-nums ${big ? 'text-3xl' : 'text-2xl'}`}>
        {value}
        {unit && <small className="ml-1 font-sans text-sm font-normal text-muted">{unit}</small>}
      </dd>
    </div>
  )
}

const greetingKey = (now: number) => {
  const h = new Date(now).getHours()
  return h >= 4 && h < 12 ? 'home.morning' : h >= 12 && h < 17 ? 'home.afternoon' : 'home.evening'
}

export default function DeviceList() {
  const { t } = useTranslation()
  const { devices, alerts, loaded, error, refresh, upsertAlert } = useLive()
  const call = useCall()
  const navigate = useNavigate()
  const now = useNow()
  const callBusy = call.status !== 'idle' && call.status !== 'ended'
  // A wearer login sees its own watch only: no add, no acknowledge / call banners.
  const { caregiver } = useAuth()
  const wearer = caregiver?.role === 'wearer'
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
  const online = devices.filter((d) => computeStatus(d.last_seen, now) === 'online').length
  const worn = devices.filter((d) => currentWorn(d, now)).length
  const openTotal = devices.reduce((n, d) => n + openAlertCount(d, alerts), 0)
  const levels = devices.flatMap((d) => (d.battery == null ? [] : [d.battery]))
  const lowest = levels.length ? Math.min(...levels) : null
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
        <div>
          <motion.div
            variants={REVEAL}
            className="overflow-hidden rounded-card border border-line/60 bg-(--scene-sky-a) shadow-card lg:grid lg:min-h-88 lg:grid-cols-[2fr_3fr]"
          >
            <div className="flex flex-col items-start p-5 sm:p-8 lg:self-center lg:pb-24">
              <p className="flex items-center gap-2.5 font-semibold text-gold-ink">
                <span className="h-0.5 w-6 shrink-0 rounded-full bg-gold" aria-hidden="true" />
                {t(greetingKey(now), { name: caregiver?.name || caregiver?.email || '' })}
              </p>
              <h2 className="text-display mt-2">{t('devices.title')}</h2>
              <p className="mt-1.5 text-ink">{t('devices.subtitle')}</p>
              {addWatch && <div className="mt-4 max-sm:hidden">{addWatch}</div>}
            </div>
            <PeopleStrip className="h-60 px-3 pb-3 sm:h-72 lg:h-full lg:p-3" />
          </motion.div>
          {!(loaded && devices.length === 0) && !(error && !loaded) && (
            <motion.dl
              variants={REVEAL}
              aria-label={t('home.summary')}
              className="relative z-10 mx-3 -mt-16 grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-line/80 bg-line/80 shadow-lift sm:mx-8 lg:grid-cols-4"
            >
              {loaded ? (
                <>
                  <Stat big icon={Wifi} label={t('status.online')} value={`${fmtInt(online)} / ${fmtInt(devices.length)}`} />
                  <Stat big icon={ShieldCheck} label={t('wear.worn')} value={`${fmtInt(worn)} / ${fmtInt(devices.length)}`} />
                  <Stat big icon={BellRing} label={t('home.openAlerts')} value={fmtInt(openTotal)} alert={openTotal > 0} />
                  <Stat big icon={BatteryMedium} label={t('home.lowestBattery')} value={lowest == null ? '—' : fmtPercent(lowest)} alert={lowest != null && lowest < LOW_BATTERY} />
                </>
              ) : (
                [0, 1, 2, 3].map((i) => (
                  <div key={i} className="bg-surface px-4 py-4" aria-hidden="true">
                    <Bone className="h-3.5 w-20" />
                    <Bone className="mt-2 h-7 w-14" />
                  </div>
                ))
              )}
            </motion.dl>
          )}
          {/* phones: below the summary, so it does not cover the picture */}
          {addWatch && devices.length > 0 && <div className="mt-4 grid px-3 sm:hidden">{addWatch}</div>}
        </div>
        {error && <ErrorNote message={error} onRetry={() => void refresh()} />}
        {!loaded && !error && <CardsSkeleton heading={false} />}
        {loaded && !error && devices.length === 0 && (
          <EmptyState icon={Watch} art="watch" title={t('devices.empty')} action={addWatch}>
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
                    <span className="grid h-20 w-16 shrink-0 place-items-center rounded-2xl bg-primary-soft">
                      <WatchArt className="h-18" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <strong className="line-clamp-2 font-display text-2xl leading-tight font-semibold [overflow-wrap:anywhere]">{d.name || d.id}</strong>
                      <div className="truncate text-sm text-muted">{d.id}</div>
                    </div>
                    <ChevronRight className="size-6 shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={computeStatus(d.last_seen, now)} />
                    <WornPill worn={currentWorn(d, now)} />
                    {open > 0 && <Pill tone="alert">{t('devices.openAlerts', { count: open })}</Pill>}
                  </div>
                  <div>
                    <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-line bg-line">
                      <Stat icon={HeartPulse} label={t('vitals.hr')} value={d.vitals ? fmtInt(d.vitals.hr) : '—'} unit={d.vitals ? t('vitals.bpm') : undefined} />
                      <Stat icon={Droplets} label={t('vitals.spo2')} value={d.vitals?.spo2 != null ? fmtPercent(d.vitals.spo2) : '—'} />
                      <Stat icon={BatteryMedium} label={t('battery.title')} value={d.battery == null ? '—' : fmtPercent(d.battery)} alert={d.battery != null && d.battery < LOW_BATTERY} />
                    </dl>
                    <p className="mt-2 text-sm text-muted">
                      {d.vitals ? `${t('vitals.measured', { ago: timeAgo(d.vitals.measured_at, now) })} · ${t('vitals.uncalibrated')}` : t('vitals.none')}
                    </p>
                  </div>
                  <div className="mt-auto flex flex-col gap-1 border-t border-line/80 pt-3">
                    <LastEvent event={d.last_event} now={now} />
                    <span className="inline-flex items-center gap-1.5 text-muted">
                      <Clock className="size-4 shrink-0" aria-hidden />
                      {t('common.lastUpdate', { ago: timeAgo(d.last_seen, now) })}
                    </span>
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
