import { useCall, type CallStatus } from '../call'
import { useLive } from '../live'
import { useNow } from '../lib/useNow'
import type { Device } from '../types'

const STATUS_TEXT: Partial<Record<CallStatus, string>> = {
  connecting: 'Starting microphone…',
  calling: 'Calling watch…',
  joining: 'Connecting…',
}

function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

interface IncomingProps {
  device: Pick<Device, 'id' | 'name'>
  onAccept: () => void
  onReject: () => void
}

export function IncomingCallBanner({ device, onAccept, onReject }: IncomingProps) {
  return (
    <div className="banner banner-call" role="alert">
      <div>
        <strong>Incoming call from {device.name || device.id}</strong>
        <div className="muted-on-dark">The watch wearer is calling you.</div>
      </div>
      <div className="btn-row">
        <button onClick={onAccept}>Accept</button>
        <button className="ghost-on-dark" onClick={onReject}>
          Reject
        </button>
      </div>
    </div>
  )
}

/** Global call UI: incoming-call banners and the in-call bar. Rendered once under the header. */
export function CallPanel() {
  const call = useCall()
  const { devices, incomingCalls } = useLive()
  const now = useNow()
  const name = (id: string | null) => {
    const d = devices.find((x) => x.id === id)
    return d?.name || id || ''
  }

  const incoming = call.status === 'idle' || call.status === 'ended' ? Object.values(incomingCalls) : []

  return (
    <>
      {incoming.map((c) => (
        <IncomingCallBanner
          key={c.device_id}
          device={{ id: c.device_id, name: name(c.device_id) }}
          onAccept={() => void call.accept(c.device_id)}
          onReject={() => call.reject(c.device_id)}
        />
      ))}
      {call.status !== 'idle' && (
        <div className={`callbar callbar-${call.status}`} role="status">
          <div>
            <strong>{name(call.deviceId)}</strong>{' '}
            {call.status === 'active' ? (
              <span>
                In call {call.startedAt ? duration(now - call.startedAt) : ''}
                {call.muted ? ' (muted)' : ''}
              </span>
            ) : call.status === 'ended' ? (
              <span>{call.message ?? 'Call ended'}</span>
            ) : (
              <span>{STATUS_TEXT[call.status]}</span>
            )}
          </div>
          <div className="btn-row">
            {call.status === 'active' && (
              <button className="secondary" onClick={call.toggleMute}>
                {call.muted ? 'Unmute' : 'Mute'}
              </button>
            )}
            {call.status === 'ended' ? (
              <button className="secondary" onClick={call.dismiss}>
                Close
              </button>
            ) : (
              <button className="danger" onClick={call.hangup}>
                Hang up
              </button>
            )}
          </div>
        </div>
      )}
    </>
  )
}
