import { Link, useParams } from 'react-router-dom'
import { useCall } from '../call'
import { AlertBanner } from '../components/AlertBanner'
import { Battery } from '../components/Battery'
import { LanguageSelect } from '../components/LanguageSelect'
import { VitalsPanel } from '../components/VitalsPanel'
import { SimulatedBadge, StatusBadge } from '../components/StatusBadge'
import { useLive } from '../live'
import { computeStatus, fmtTime, timeAgo } from '../lib/time'
import { useNow } from '../lib/useNow'
import type { Alert, VoiceAction } from '../types'

const ACTION_LABEL: Record<VoiceAction, string | null> = { none: null, sos: 'SOS requested', measure_vitals: 'measure vitals' }

/** Event types shown with a friendlier label in the history table. */
const EVENT_LABEL: Record<string, string> = {
  STANDUP_WARNING: 'Stand-up warning',
  BATTERY_LOW: 'Battery low',
  VITALS: 'Vitals',
}

function alertState(a: Alert): string {
  if (a.state === 'open') return 'open'
  if (a.state === 'cancelled') return 'cancelled'
  return `acknowledged by ${a.acknowledged_by ?? 'unknown'} at ${fmtTime(a.acknowledged_at)}`
}

function smsText(a: Alert): string {
  const s = a.sms
  if (!s || s.status === 'none') return 'none'
  const n = `${s.attempts} attempt${s.attempts === 1 ? '' : 's'}`
  return `${s.status} (${n})${s.status === 'failed' && s.last_error ? ` – ${s.last_error}` : ''}`
}

const byTimeDesc = (a: string | null, b: string | null) => (Date.parse(b ?? '') || 0) - (Date.parse(a ?? '') || 0)

export default function DevicePage() {
  const { deviceId = '' } = useParams()
  const { devices, events, alerts, voices, vitals, loaded, error, refresh, upsertAlert, upsertDevice } = useLive()
  const call = useCall()
  const now = useNow()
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
  const devVitals = vitals
    .filter((v) => v.device_id === deviceId)
    .sort((a, b) => byTimeDesc(a.measured_at, b.measured_at))
    .slice(0, 50)
  const open = devAlerts.filter((a) => a.state === 'open')

  return (
    <section>
      <p>
        <Link to="/">← Devices</Link>
      </p>
      {error && (
        <p className="error">
          {error} <button className="secondary" onClick={() => void refresh()}>Retry</button>
        </p>
      )}
      {!loaded && <p className="muted">Loading…</p>}
      {loaded && !device && !error && <p className="muted">Device not found.</p>}
      {device && (
        <>
          <div className="title-row">
            <h2>
              {device.name || device.id} <StatusBadge status={computeStatus(device.last_seen, now)} />
            </h2>
            <button onClick={() => void call.start(device.id)} disabled={callBusy}>
              {callBusy && call.deviceId === device.id ? 'In call…' : 'Call watch'}
            </button>
          </div>
          <div className="meta-row">
            <span className="muted">Last update: {timeAgo(device.last_seen, now)}</span>
            <Battery percent={device.battery} />
            <LanguageSelect device={device} onSaved={upsertDevice} />
          </div>

          {open.map((a) => (
            <AlertBanner key={a.id} alert={a} onAcknowledged={upsertAlert} />
          ))}

          <VitalsPanel device={device} history={devVitals} now={now} />

          <h3>Alert history</h3>
          {devAlerts.length === 0 ? (
            <p className="muted">No alerts recorded.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Time</th>
                    <th>State</th>
                    <th>SMS</th>
                  </tr>
                </thead>
                <tbody>
                  {devAlerts.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <span className={`badge type-${a.type}`}>{a.type.replace('_', ' ')}</span> <SimulatedBadge source={a.source} />
                      </td>
                      <td>{fmtTime(a.created_at)}</td>
                      <td>{alertState(a)}</td>
                      <td>{smsText(a)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3>Recent assistant conversations</h3>
          {devVoices.length === 0 ? (
            <p className="muted">No assistant conversations yet.</p>
          ) : (
            <ul className="voice-list">
              {devVoices.map((v) => (
                <li key={v.id}>
                  <div className="muted">
                    {fmtTime(v.created_at)}{' '}
                    {ACTION_LABEL[v.action ?? 'none'] && <span className={`badge action-${v.action}`}>{ACTION_LABEL[v.action]}</span>}
                  </div>
                  <div className="q">“{v.transcript || '(nothing heard)'}”</div>
                  {v.reply && <div>{v.reply}</div>}
                  {v.error && <div className="err">Failed: {v.error}</div>}
                </li>
              ))}
            </ul>
          )}

          <h3>Recent events</h3>
          {devEvents.length === 0 ? (
            <p className="muted">No events yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Value</th>
                    <th>Mode</th>
                    <th>Device time</th>
                  </tr>
                </thead>
                <tbody>
                  {devEvents.map((e) => (
                    <tr key={e.id}>
                      <td>
                        {EVENT_LABEL[e.type] ?? e.type} <SimulatedBadge source={e.source} />
                      </td>
                      <td>{e.value ?? '—'}</td>
                      <td>{e.mode ?? 'unknown'}</td>
                      <td>{fmtTime(e.device_ts)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  )
}
