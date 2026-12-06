import { fmtTime, timeAgo } from '../lib/time'
import type { Device, Vitals } from '../types'

/** Tiny inline SVG line (no chart library). Values are drawn oldest -> newest, left -> right. */
export function Sparkline({ values, label, width = 160, height = 36 }: { values: number[]; label: string; width?: number; height?: number }) {
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values
    .map((v, i) => `${((i / (values.length - 1)) * (width - 4) + 2).toFixed(1)},${(height - 2 - ((v - min) / span) * (height - 4)).toFixed(1)}`)
    .join(' ')
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  )
}

/** Latest HR / SpO2 with age, sparklines and a short history list. `history` is newest first. */
export function VitalsPanel({ device, history, now }: { device: Device; history: Vitals[]; now: number }) {
  const latest = history[0] ?? (device.vitals ? { ...device.vitals, id: -1 } : null)
  const chrono = history.slice(0, 30).reverse()
  return (
    <div className="card vitals">
      <div className="vitals-head">
        <strong>Heart rate &amp; SpO2</strong>
        <span className="badge uncalibrated">uncalibrated demo readings</span>
      </div>
      {!latest ? (
        <p className="muted">No readings yet.</p>
      ) : (
        <>
          <div className="vitals-now">
            <div>
              <div className="big">{latest.hr} <small>bpm</small></div>
              <Sparkline values={chrono.map((v) => v.hr)} label="Heart rate trend" />
            </div>
            <div>
              <div className="big">{latest.spo2} <small>% SpO2</small></div>
              <Sparkline values={chrono.map((v) => v.spo2)} label="SpO2 trend" />
            </div>
          </div>
          <p className="muted">Measured {timeAgo(latest.measured_at, now)}</p>
          {history.length > 1 && (
            <details>
              <summary>History ({history.length})</summary>
              <ul className="vitals-list">
                {history.slice(0, 20).map((v) => (
                  <li key={v.id}>
                    {fmtTime(v.measured_at)} — {v.hr} bpm, {v.spo2}%
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  )
}
