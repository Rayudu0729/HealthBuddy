import { BatteryCharging, ChevronLeft, Clock, History, Languages, ListTree, MapPin, MessageCircle, Phone, ShieldCheck, Siren } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { useCall } from '../call'
import { AlertBanner, AlertStack } from '../components/AlertBanner'
import { apiErrorText, FormError } from '../components/AuthForms'
import { BatteryGauge, BatterySkeleton, LOW_BATTERY } from '../components/Battery'
import { Bone, PanelSkeleton, Spinner } from '../components/brand/Loader'
import { LanguageSelect } from '../components/LanguageSelect'
import { LiveLocation } from '../components/LiveLocation'
import { Location, LocationPreview } from '../components/Location'
import { VitalsPanel, VitalsSkeleton } from '../components/VitalsPanel'
import { Zones } from '../components/Zones'
import { WatchSettings } from '../components/WatchSettings'
import { HistoryFilter } from '../components/HistoryFilter'
import { SimulatedBadge, StatusBadge } from '../components/StatusBadge'
import { currentWorn, LastEvent, WornPill } from '../components/WearStatus'
import { SpeakButton, statusSpeech } from '../components/ReadAloud'
import { btn, Card, CardTitle, ErrorNote, Pill, Reveal, SceneHeader, Stagger, type PillTone } from '../components/ui'
import { useLive } from '../live'
import { api } from '../lib/api'
import { phoneFix } from '../lib/phoneLocation'
import { computeStatus, fmtTime, timeAgo } from '../lib/time'
import { useNow } from '../lib/useNow'
import type { Alert, DeviceEvent, ToolCallDetail, VoiceAction } from '../types'

const ACTION_LABEL: Record<VoiceAction, string | null> = { none: null, sos: 'device.actionSos', measure_vitals: 'device.actionVitals' }
const ACTION_TONE: Record<VoiceAction, PillTone> = { none: 'neutral', sos: 'alert', measure_vitals: 'ok' }

/** Translated timeline label; unknown types show as sent. */
function eventLabel(e: DeviceEvent, t: TFunction): string {
  const label = t(`event.${e.type}`, { defaultValue: e.type })
  if (e.type === 'MCP_TOOL_CALL' && e.detail && typeof e.detail.tool === 'string') {
    const d = e.detail as ToolCallDetail
    return `${label}: ${d.server} · ${d.tool} (${t(d.ok ? 'event.toolOk' : 'event.toolFailed')})`
  }
  if (e.detail && 'zone' in e.detail) return `${label}: ${String(e.detail.zone)}`
  if (e.type !== 'MISSED_CALL' || !e.direction) return label
  return `${label} (${t(e.direction === 'incoming' ? 'event.missedIncoming' : 'event.missedOutgoing')})`
}

/** Timeline dot colour: red only for emergencies, amber for warnings. */
function eventTone(type: string): string {
  if (type === 'SOS' || type === 'FALL') return 'bg-alert'
  if (['STRAP_OPEN', 'BATTERY_LOW', 'STANDUP_WARNING', 'MISSED_CALL', 'ZONE_LEFT', 'ZONE_UNSAFE'].includes(type)) return 'bg-warn'
  if (type === 'HEARTBEAT') return 'bg-muted'
  return 'bg-primary'
}

const alertTone = (t: Alert['type']): PillTone => (t === 'SOS' || t === 'FALL' ? 'alert' : 'warn')

function alertState(a: Alert, t: TFunction): string {
  if (a.state === 'open') return t('alert.stateOpen')
  if (a.state === 'cancelled') return t('alert.stateCancelled')
  return t('alert.stateAcked', { who: a.acknowledged_by ?? t('alert.someone'), time: fmtTime(a.acknowledged_at) })
}

function smsText(a: Alert, t: TFunction): string {
  const s = a.sms
  if (!s || s.status === 'none') return t('alert.smsNone')
  const n = t('alert.attempts', { count: s.attempts })
  let status = t(`alert.smsStatus.${s.status}`, { defaultValue: s.status })
  // fan-out to several emergency contacts: show how many went out
  if (s.total != null && s.total > 1) status += ` ${t('alert.smsOf', { sent: s.sent ?? 0, total: s.total })}`
  return `${status} (${n})${s.status === 'failed' && s.last_error ? ` – ${s.last_error}` : ''}`
}

/** Loading layout in the shape of the device page: title, vitals + timeline, battery + call. */
function DeviceSkeleton() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4 sm:gap-5" role="status" aria-label={t('app.loading')}>
      <div>
        <Bone className="h-9 w-64 max-w-full" />
        <Bone className="mt-3 h-4 w-40" />
      </div>
      <div className="flex flex-col gap-4 sm:gap-5 lg:grid lg:grid-cols-3 lg:items-start">
        <div className="flex flex-col gap-4 sm:gap-5 lg:col-span-2">
          <VitalsSkeleton />
          <PanelSkeleton lines={4} media={false} className="max-lg:hidden" />
        </div>
        <div className="flex flex-col gap-4 sm:gap-5">
          <BatterySkeleton />
          <PanelSkeleton lines={1} />
        </div>
      </div>
    </div>
  )
}

/** Wearer login (R4): send SOS from the phone, same path as the watch button (alert, SMS, push). */
function SosCard({ deviceId, className = '' }: { deviceId: string; className?: string }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function send() {
    if (!window.confirm(t('sos.confirm'))) return
    setBusy(true)
    setErr(null)
    try {
      await api.sos(deviceId, await phoneFix())
      setSent(true)
    } catch (x) {
      setErr(apiErrorText(x, t, {}, t('sos.failed')))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className={className}>
      <CardTitle icon={Siren}>{t('sos.title')}</CardTitle>
      <p className="mb-3 text-muted">{t('sos.help')}</p>
      <p className="mb-3 text-sm text-muted">{t('sos.locationNote')}</p>
      <button className={btn('danger', 'min-h-14 w-full text-lg')} onClick={() => void send()} disabled={busy}>
        {busy ? <Spinner /> : <Siren className="size-6" aria-hidden />}
        {t('sos.button')}
      </button>
      {sent && (
        <p role="status" className="mt-3 font-semibold text-ok-ink">
          {t('sos.sent')}
        </p>
      )}
      <FormError message={err} />
    </Card>
  )
}

const byTimeDesc = (a: string | null, b: string | null) => (Date.parse(b ?? '') || 0) - (Date.parse(a ?? '') || 0)

export default function DevicePage() {
  const { t } = useTranslation()
  const { deviceId = '' } = useParams()
  const { devices, events, alerts, voices, vitals, fixes, locationStates, loaded, error, refresh, upsertAlert, upsertDevice, setLocationState } = useLive()
  const call = useCall()
  const now = useNow()
  // Wearer login (R4): sees the watch, can send SOS; no calls, acknowledge, locate or settings (the API answers 403).
  const wearer = useAuth().caregiver?.role === 'wearer'
  const devVoices = voices
    .filter((v) => v.device_id === deviceId)
    .sort((a, b) => byTimeDesc(a.created_at, b.created_at))
    .slice(0, 20)
  const callBusy = call.status !== 'idle' && call.status !== 'ended'

  const device = devices.find((d) => d.id === deviceId)
  const devAlerts = alerts.filter((a) => a.device_id === deviceId).sort((a, b) => byTimeDesc(a.created_at, b.created_at))
  const devEvents = events
    .filter((e) => e.device_id === deviceId)
    .sort((a, b) => byTimeDesc(a.received_at, b.received_at))
    .slice(0, 50)
  // R3 history filter result for this watch (null = live timeline).
  const [filtered, setFiltered] = useState<{ deviceId: string; events: DeviceEvent[] } | null>(null)
  const filteredEvents = filtered?.deviceId === deviceId ? filtered.events : null
  const shownEvents = filteredEvents ?? devEvents
  const devVitals = vitals
    .filter((v) => v.device_id === deviceId)
    .sort((a, b) => byTimeDesc(a.measured_at, b.measured_at))
    .slice(0, 50)
  const open = devAlerts.filter((a) => a.state === 'open')
  // Newest alert / event that carried a GPS fix.
  const located = [
    ...devAlerts.map((a) => ({ lat: a.lat, lon: a.lon, fix: a.fix_age_s, at: a.created_at, what: a.type as string })),
    ...devEvents.map((e) => ({ lat: e.lat, lon: e.lon, fix: e.fix_age_s, at: e.received_at, what: e.type })),
  ]
    .filter((l) => l.lat != null && l.lon != null)
    .sort((a, b) => byTimeDesc(a.at, b.at))[0]
  const devFixes = fixes.filter((f) => f.device_id === deviceId).sort((a, b) => b.id - a.id)

  const startCall = () => device && void call.start(device.id)
  const callLabel = callBusy && call.deviceId === device?.id ? t('call.inCallShort') : t('call.callWatch')

  return (
    <section className="relative flex flex-col gap-4 sm:gap-5">
      <Reveal className="self-start">
        <Link to="/" className="group inline-flex min-h-11 items-center gap-1 font-semibold text-primary">
          <ChevronLeft className="size-5 transition-transform duration-200 group-hover:-translate-x-0.5" aria-hidden />
          {t('device.back')}
        </Link>
      </Reveal>
      {error && <ErrorNote message={error} onRetry={() => void refresh()} />}
      {!loaded && !error && <DeviceSkeleton />}
      {loaded && !device && !error && <p className="text-muted">{t('device.notFound')}</p>}
      {device && (
        <>
          {/* Alerts first, never part of the staggered entrance. */}
          <AlertStack items={wearer ? [] : open}>
            {(a) => <AlertBanner alert={a} onAcknowledged={upsertAlert} onCall={startCall} callBusy={callBusy} />}
          </AlertStack>

          {/* slides up smoothly when an acknowledged alert above leaves */}
          {/* own Stagger: this block mounts after data loads, when the route's Stagger has already run */}
          <Stagger layout="position" className="flex flex-col gap-4 sm:gap-5">
            <SceneHeader people={false} scene="inset-y-0 right-0 w-full sm:w-3/5" className="p-5 sm:p-7">
              <div className="relative min-w-0 sm:max-w-[70%]">
              <h2 className="text-display flex flex-wrap items-center gap-3">
                <span className="min-w-0 truncate">{device.name || device.id}</span> <StatusBadge status={computeStatus(device.last_seen, now)} />
                <WornPill worn={currentWorn(device, now)} />
              </h2>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="size-4" aria-hidden />
                  {t('common.lastUpdate', { ago: timeAgo(device.last_seen, now) })}
                </span>
                <LastEvent event={device.last_event} now={now} />
              </p>
              <SpeakButton text={statusSpeech(t, device, now)} className="mt-4 w-full sm:w-fit sm:items-start" />
              </div>
            </SceneHeader>

            {/* Phone: one column in `order`. Desktop: main column (2/3) + side column (1/3). */}
            <div className="flex flex-col gap-4 sm:gap-5 lg:grid lg:grid-cols-3 lg:items-start">
              <div className="contents lg:col-span-2 lg:flex lg:flex-col lg:gap-5">
                <div className="order-2 lg:order-none">
                  <VitalsPanel device={device} history={devVitals} now={now} />
                </div>

                <Card className="order-6 lg:order-none">
                  <CardTitle icon={ListTree}>{t('device.timeline')}</CardTitle>
                  <HistoryFilter key={device.id} deviceId={device.id} onResult={(ev) => setFiltered(ev ? { deviceId: device.id, events: ev } : null)} />
                  {filteredEvents && <p className="mb-3 text-sm font-semibold text-muted">{t('history.showing', { count: filteredEvents.length })}</p>}
                  {shownEvents.length === 0 ? (
                    <p className="text-muted">{t(filteredEvents ? 'history.none' : 'device.noEvents')}</p>
                  ) : (
                    <ol className="relative ml-1.5 border-l-2 border-line">
                      {shownEvents.map((e) => (
                        <li key={e.id} className="relative pb-4 pl-6 last:pb-0">
                          <span className={`absolute top-2 -left-[7px] size-3 rounded-full ring-4 ring-surface ${eventTone(e.type)}`} aria-hidden="true" />
                          <div className="flex flex-wrap items-center gap-x-2">
                            <strong>{eventLabel(e, t)}</strong> <SimulatedBadge source={e.source} />{' '}
                            {e.type === 'SOS' || e.type === 'FALL' ? null : <Location lat={e.lat} lon={e.lon} fixAgeS={e.fix_age_s} />}
                          </div>
                          {(e.type === 'SOS' || e.type === 'FALL') && <LocationPreview lat={e.lat} lon={e.lon} fixAgeS={e.fix_age_s} />}
                          <div className="text-sm text-muted">
                            {t('event.meta', {
                              time: fmtTime(e.device_ts),
                              value: e.value ?? '—',
                              mode: e.mode ? t(`mode.${e.mode}`, { defaultValue: e.mode }) : t('event.modeUnknown'),
                            })}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </Card>

                <Card className="order-7 lg:order-none">
                  <CardTitle icon={History}>{t('device.alertHistory')}</CardTitle>
                  {devAlerts.length === 0 ? (
                    <p className="text-muted">{t('device.noAlerts')}</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {devAlerts.map((a) => (
                        <li key={a.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-4">
                          <div className="flex shrink-0 items-center gap-2 sm:w-44">
                            <Pill tone={alertTone(a.type)}>{t(`alertShort.${a.type}`, { defaultValue: a.type })}</Pill> <SimulatedBadge source={a.source} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold">{fmtTime(a.created_at)}</div>
                            <div className="text-muted">
                              {alertState(a, t)} · {t('alert.sms', { text: smsText(a, t) })}
                            </div>
                            {a.lat != null && <LocationPreview lat={a.lat} lon={a.lon} fixAgeS={a.fix_age_s} />}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              <div className="contents lg:flex lg:flex-col lg:gap-5">
                {wearer ? (
                  <SosCard deviceId={device.id} className="order-1 lg:order-none" />
                ) : (
                  <Card className="order-1 lg:order-none">
                    <CardTitle icon={Phone}>{t('call.title')}</CardTitle>
                    <p className="mb-3 text-muted">{t('call.help')}</p>
                    <button className={btn('primary', 'min-h-13 w-full text-lg')} onClick={startCall} disabled={callBusy}>
                      <Phone className="size-5" aria-hidden />
                      {callLabel}
                    </button>
                  </Card>
                )}

                <Card className="order-3 lg:order-none">
                  <CardTitle
                    icon={BatteryCharging}
                    right={device.battery != null && device.battery < LOW_BATTERY ? <Pill tone="alert">{t('battery.low')}</Pill> : undefined}
                  >
                    {t('battery.title')}
                  </CardTitle>
                  <BatteryGauge percent={device.battery} />
                  <p className="mt-2 text-sm text-muted">
                    {device.battery == null ? t('battery.unknown') : t('battery.reported', { ago: timeAgo(device.battery_at, now) })}
                  </p>
                </Card>

                <Card className="order-4 lg:order-none">
                  <CardTitle icon={MapPin}>{t('location.title')}</CardTitle>
                  {wearer ? (
                    located ? (
                      <LocationPreview lat={located.lat} lon={located.lon} fixAgeS={located.fix ?? null} />
                    ) : (
                      <p className="text-muted">{t('sos.noLocation')}</p>
                    )
                  ) : (
                    <LiveLocation
                      deviceId={device.id}
                      state={locationStates[device.id]}
                      fixes={devFixes}
                      fallback={located ? { lat: located.lat!, lon: located.lon!, fixAgeS: located.fix ?? null, at: located.at, what: located.what } : undefined}
                      now={now}
                      onState={setLocationState}
                    />
                  )}
                </Card>

                {!wearer && (
                  <Card className="order-5 lg:order-none">
                    <CardTitle icon={ShieldCheck}>{t('zones.title')}</CardTitle>
                    <Zones key={device.id} deviceId={device.id} fix={devFixes.find((f) => f.status === 'fix')} />
                  </Card>
                )}

                {!wearer && (
                  <Card className="order-8 lg:order-none">
                    <CardTitle icon={Languages}>{t('watchLang.title')}</CardTitle>
                    <LanguageSelect device={device} onSaved={upsertDevice} />
                  </Card>
                )}

                <Card className="order-9 lg:order-none">
                  <CardTitle icon={MessageCircle}>{t('device.assistant')}</CardTitle>
                  {devVoices.length === 0 ? (
                    <p className="text-muted">{t('device.noAssistant')}</p>
                  ) : (
                    <ul className="flex flex-col gap-3">
                      {devVoices.map((v) => {
                        const action = ACTION_LABEL[v.action ?? 'none']
                        return (
                          <li key={v.id} className="rounded-2xl border border-line/60 bg-sunken/70 p-3">
                            <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
                              {fmtTime(v.created_at)} {action && <Pill tone={ACTION_TONE[v.action]}>{t(action)}</Pill>}
                            </div>
                            <div className="mt-1 font-semibold">“{v.transcript || t('device.nothingHeard')}”</div>
                            {v.reply && <div className="mt-1">{v.reply}</div>}
                            {v.error && <div className="mt-1 text-sm font-semibold text-alert-ink">{t('device.failed', { error: v.error })}</div>}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </Card>

                {!wearer && <WatchSettings device={device} onSaved={upsertDevice} className="order-10 lg:order-none" />}
              </div>
            </div>
          </Stagger>
        </>
      )}
    </section>
  )
}
