export type DeviceStatus = 'online' | 'stale' | 'offline'

export interface Device {
  id: string
  name: string
  last_seen: string | null
  status: DeviceStatus
  open_alerts: number
  /** last reported battery percent (HEARTBEAT.battery / BATTERY_LOW.value) */
  battery: number | null
  battery_at: string | null
  /** assistant / prompt language */
  language: Language
  /** latest vitals reading, uncalibrated */
  vitals: { hr: number; spo2: number; measured_at: string } | null
}

export type Language = 'en' | 'hi' | 'te'

export interface Vitals {
  id: number
  device_id: string
  event_id: string
  hr: number
  spo2: number
  measured_at: string
  received_at: string
}

export type VoiceAction = 'none' | 'sos' | 'measure_vitals'

export interface DeviceEvent {
  id: number
  device_id: string
  event_id: string
  type: string
  value: number | null
  mode: string | null
  source: 'device' | 'simulated'
  device_ts: string | null
  received_at: string
}

export interface Alert {
  id: number
  device_id: string
  event_id: string
  type: 'SOS' | 'FALL' | 'STRAP_OPEN'
  value: number | null
  source: 'device' | 'simulated'
  state: 'open' | 'acknowledged' | 'cancelled'
  created_at: string
  acknowledged_at: string | null
  acknowledged_by: string | null
  sms: {
    status: 'pending' | 'sent' | 'failed' | 'none'
    attempts: number
    last_error: string | null
    sent_at: string | null
  }
}

export interface VoiceExchange {
  id: number
  device_id: string
  transcript: string | null
  reply: string | null
  error: string | null
  action: VoiceAction
  created_at: string
}

/** SSE `call` event payload */
export interface CallNotice {
  device_id: string
  state: 'ringing' | 'active' | 'ended'
  initiator: 'device' | 'caregiver'
}

export interface Caregiver {
  id: number | string
  email: string
  name: string
}
