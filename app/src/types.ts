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
  vitals: { hr: number; spo2: number | null; measured_at: string } | null
  /** wearer profile (caregiver free text; never used by the assistant) */
  age?: number | null
  notes?: string | null
  /** R3: last strap event (true = STRAP_CLOSED, false = STRAP_OPEN), null = never reported */
  worn?: boolean | null
  /** R3: newest event other than HEARTBEAT */
  last_event?: { type: string; at: string | null } | null
}

export type Language = 'en' | 'hi' | 'te'

export interface Vitals {
  id: number
  device_id: string
  event_id: string
  hr: number
  /** null for heart-rate-only readings (HW-827 pulse sensor) */
  spo2: number | null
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
  source: 'device' | 'simulated' | 'app'
  device_ts: string | null
  received_at: string
  /** GPS location the watch attached (SOS / FALL with a fix < 10 min old), else null */
  lat?: number | null
  lon?: number | null
  /** age of the GPS fix at the event, seconds */
  fix_age_s?: number | null
  /** MCP_TOOL_CALL only: server, tool, ok/error, duration */
  detail?: ToolCallDetail | Record<string, unknown> | null
  /** MISSED_CALL only, from the watch's view */
  direction?: 'incoming' | 'outgoing' | null
}

export interface Alert {
  id: number
  device_id: string
  event_id: string
  type: 'SOS' | 'FALL' | 'STRAP_OPEN' | 'MISSED_CALL' | 'ZONE_LEFT' | 'ZONE_UNSAFE'
  value: number | null
  source: 'device' | 'simulated' | 'app'
  state: 'open' | 'acknowledged' | 'cancelled'
  created_at: string
  acknowledged_at: string | null
  acknowledged_by: string | null
  lat?: number | null
  lon?: number | null
  fix_age_s?: number | null
  /** ZONE_LEFT / ZONE_UNSAFE only: zone name */
  zone?: string | null
  sms: {
    status: 'pending' | 'sent' | 'failed' | 'none'
    attempts: number
    last_error: string | null
    sent_at: string | null
    /** fan-out to emergency contacts: SMS sent out of SMS queued */
    sent?: number
    total?: number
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

/** On-demand location command state (GET /devices/:id/location, SSE `location_state`). */
export interface LocationState {
  device_id: string
  /** "Locate now" asked and not answered yet (expires after 5 min) */
  locate_pending: boolean
  locate_requested_at: string | null
  /** tracking session running; it ends by itself at track_until */
  tracking: boolean
  track_interval_s: number | null
  track_started_at: string | null
  track_until: string | null
}

/** Fix (or "no fix" answer) the watch uploaded for a locate request / tracking session (SSE `location`). */
export interface LocationFix {
  id: number
  device_id: string
  reason: 'locate' | 'track'
  /** no_fix = GPS on but no fix yet; disabled = watch built without GPS */
  status: 'fix' | 'no_fix' | 'disabled'
  lat: number | null
  lon: number | null
  fix_age_s: number | null
  sats: number | null
  hdop: number | null
  received_at: string
}

/** Safe / unsafe circle of a watch; the server alerts on leaving a safe or entering an unsafe one. */
export interface Zone {
  id: number
  device_id: string
  name: string
  kind: 'safe' | 'unsafe'
  lat: number
  lon: number
  radius_m: number
  /** null = no GPS fix checked yet */
  inside: boolean | null
  checked_at: string | null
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
  /** E.164; null for accounts created before sign-up existed */
  phone?: string | null
  /** account role (R4); missing on older servers = caregiver */
  role?: AccountRole
}

/** caregiver: signs up, follows watches; wearer: login made by a watch owner, sees that watch only; admin: audit log only. */
export type AccountRole = 'caregiver' | 'wearer' | 'admin'

export interface AuditEntry {
  id: number
  at: string
  actor_id: number | null
  actor_email: string | null
  actor_role: string | null
  action: string
  device_id: string | null
  target: string | null
  outcome: 'ok' | 'denied' | 'failed'
  ip: string | null
}

/** Emergency contact for SMS alerts, in sending order. */
export interface Contact {
  name: string
  phone: string
}

export type DeviceRole = 'owner' | 'caregiver' | 'wearer'

export interface Invite {
  id: number
  email: string
  expires_at: string
}

export interface Access {
  role: DeviceRole
  caregivers: { id: number; name: string; email: string; role: DeviceRole }[]
  /** pending invites; always [] for non-owners */
  invites: Invite[]
}

export interface CreatedInvite {
  invite: Invite
  code: string
  link: string
  emailed: boolean
}

export interface SignupInput {
  name: string
  email: string
  phone: string
  password: string
}

export interface PairInput {
  code: string
  name: string
  language: Language
  age?: number
  notes?: string
}

export interface DevicePatch {
  language?: Language
  name?: string
  age?: number | null
  notes?: string | null
}

/** E.164 phone number, as the backend validates it. */
export const E164 = /^\+[1-9]\d{7,14}$/

/** MCP_TOOL_CALL event detail (never contains the tool arguments) */
export interface ToolCallDetail {
  server: string
  tool: string
  ok: boolean
  error: string | null
  duration_ms: number
}

export interface McpTool {
  id: number
  name: string
  description: string
  input_schema: Record<string, unknown>
  enabled: boolean
  /** true = the watch asks the wearer to say "yes" before running it */
  is_action: boolean
  read_only_hint: boolean
}

export interface McpServer {
  id: number
  device_id: string
  name: string
  url: string
  auth_header_name: string | null
  /** masked, e.g. "••••1234"; the secret is never returned */
  auth_header_value: string | null
  enabled: boolean
  status: 'unknown' | 'connected' | 'error'
  last_error: string | null
  last_checked_at: string | null
  tools: McpTool[]
}

export interface McpServerInput {
  name: string
  url: string
  header_name?: string | null
  header_value?: string | null
}
