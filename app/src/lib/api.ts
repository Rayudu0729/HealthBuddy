import type { PhoneFix } from './phoneLocation'
import i18n from '../i18n'
import { apiUrl, getToken, isNative, setToken } from './platform'
import type {
  Access,
  Alert,
  AuditEntry,
  Caregiver,
  Contact,
  CreatedInvite,
  Device,
  DeviceEvent,
  DevicePatch,
  LocationFix,
  LocationState,
  McpServer,
  McpServerInput,
  McpTool,
  PairInput,
  SignupInput,
  Vitals,
  VoiceExchange,
  Zone,
} from '../types'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    const headers: Record<string, string> = {}
    if (init?.body) headers['Content-Type'] = 'application/json'
    const token = getToken()
    if (token) headers.Authorization = `Bearer ${token}`
    res = await fetch(apiUrl(path), {
      // web: session cookie (same origin); native: bearer token, no cookies cross-origin
      credentials: isNative ? 'omit' : 'include',
      headers: Object.keys(headers).length ? headers : undefined,
      ...init,
    })
  } catch {
    throw new ApiError(0, i18n.t('common.unreachable'))
  }
  if (res.status === 204) return undefined as T
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    /* no body */
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error ?? i18n.t('common.requestFailed', { status: res.status })
    throw new ApiError(res.status, msg)
  }
  return body as T
}

/** R5 read-aloud fallback: server TTS (WAV) for text the app already translated. */
async function speakAudio(text: string, lang: string): Promise<Blob> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(apiUrl('/speak'), { method: 'POST', credentials: isNative ? 'omit' : 'include', headers, body: JSON.stringify({ text, lang }) })
  if (!res.ok) throw new ApiError(res.status, i18n.t('common.requestFailed', { status: res.status }))
  return res.blob()
}

export const api = {
  speak: speakAudio,
  login: async (email: string, password: string) => {
    const body = isNative ? { email, password, client: 'native' } : { email, password }
    const r = await req<{ caregiver: Caregiver; token?: string }>('/auth/login', { method: 'POST', body: JSON.stringify(body) })
    if (r.token) setToken(r.token)
    return { caregiver: r.caregiver }
  },
  signup: async (input: SignupInput) => {
    const body = isNative ? { ...input, client: 'native' } : input
    const r = await req<{ caregiver: Caregiver; token?: string }>('/auth/signup', { method: 'POST', body: JSON.stringify(body) })
    if (r.token) setToken(r.token)
    return { caregiver: r.caregiver }
  },
  forgotPassword: (email: string) => req<{ ok: boolean }>('/auth/password/forgot', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (token: string, password: string) =>
    req<void>('/auth/password/reset', { method: 'POST', body: JSON.stringify({ token, password }) }),
  logout: async () => {
    try {
      await req<void>('/auth/logout', { method: 'POST' })
    } finally {
      setToken(null)
    }
  },
  me: () => req<{ caregiver: Caregiver }>('/auth/me'),
  devices: () => req<{ devices: Device[] }>('/devices'),
  device: (id: string) => req<{ device: Device }>(`/devices/${encodeURIComponent(id)}`),
  /** R3 history: optional filter by types and received time (ISO) */
  events: (id: string, limit = 50, f: { types?: string[]; from?: string; to?: string } = {}) => {
    const qs = new URLSearchParams({ limit: String(limit) })
    if (f.types?.length) qs.set('type', f.types.join(','))
    if (f.from) qs.set('from', f.from)
    if (f.to) qs.set('to', f.to)
    return req<{ events: DeviceEvent[] }>(`/devices/${encodeURIComponent(id)}/events?${qs}`)
  },
  alerts: (id: string, limit = 50) =>
    req<{ alerts: Alert[] }>(`/devices/${encodeURIComponent(id)}/alerts?limit=${limit}`),
  voice: (id: string, limit = 20) =>
    req<{ exchanges: VoiceExchange[] }>(`/devices/${encodeURIComponent(id)}/voice?limit=${limit}`),
  vitals: (id: string, limit = 50) =>
    req<{ vitals: Vitals[] }>(`/devices/${encodeURIComponent(id)}/vitals?limit=${limit}`),
  location: (id: string, limit = 100) =>
    req<{ state: LocationState; fixes: LocationFix[] }>(`/devices/${encodeURIComponent(id)}/location?limit=${limit}`),
  locate: (id: string) => req<{ state: LocationState }>(`/devices/${encodeURIComponent(id)}/location/locate`, { method: 'POST' }),
  startTracking: (id: string) =>
    req<{ state: LocationState }>(`/devices/${encodeURIComponent(id)}/location/track`, { method: 'POST', body: '{}' }),
  stopTracking: (id: string) => req<{ state: LocationState }>(`/devices/${encodeURIComponent(id)}/location/track`, { method: 'DELETE' }),
  zones: (id: string) => req<{ zones: Zone[] }>(`/devices/${encodeURIComponent(id)}/zones`),
  addZone: (id: string, zone: Pick<Zone, 'name' | 'kind' | 'lat' | 'lon' | 'radius_m'>) =>
    req<{ zone: Zone }>(`/devices/${encodeURIComponent(id)}/zones`, { method: 'POST', body: JSON.stringify(zone) }),
  deleteZone: (id: string, zoneId: number) => req<void>(`/devices/${encodeURIComponent(id)}/zones/${zoneId}`, { method: 'DELETE' }),
  patchDevice: (id: string, patch: DevicePatch) =>
    req<{ device: Device }>(`/devices/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  pairDevice: (input: PairInput) => req<{ device: Device }>('/devices/pair', { method: 'POST', body: JSON.stringify(input) }),
  deleteDevice: (id: string) => req<void>(`/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  contacts: (id: string) => req<{ contacts: Contact[] }>(`/devices/${encodeURIComponent(id)}/contacts`),
  putContacts: (id: string, contacts: Contact[]) =>
    req<{ contacts: Contact[] }>(`/devices/${encodeURIComponent(id)}/contacts`, { method: 'PUT', body: JSON.stringify({ contacts }) }),
  access: (id: string) => req<Access>(`/devices/${encodeURIComponent(id)}/access`),
  createInvite: (id: string, email: string) =>
    req<CreatedInvite>(`/devices/${encodeURIComponent(id)}/invites`, { method: 'POST', body: JSON.stringify({ email }) }),
  revokeInvite: (inviteId: number) => req<void>(`/invites/${inviteId}`, { method: 'DELETE' }),
  acceptInvite: (code: string) => req<{ device: Device }>('/invites/accept', { method: 'POST', body: JSON.stringify({ code }) }),
  removeCaregiver: (id: string, caregiverId: number | string) =>
    req<void>(`/devices/${encodeURIComponent(id)}/caregivers/${encodeURIComponent(String(caregiverId))}`, { method: 'DELETE' }),
  addWearer: (id: string, body: { name: string; email: string; password: string }) =>
    req<{ wearer: { id: number; name: string; email: string } }>(`/devices/${encodeURIComponent(id)}/wearer`, { method: 'POST', body: JSON.stringify(body) }),
  sos: (id: string, fix: PhoneFix | null = null) =>
    req<{ event: DeviceEvent; alert: Alert | null }>(`/devices/${encodeURIComponent(id)}/sos`, { method: 'POST', body: JSON.stringify(fix ?? {}) }),
  audit: (f: { action?: string; from?: string; to?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') qs.set(k, String(v))
    return req<{ entries: AuditEntry[] }>(`/admin/audit${qs.size ? '?' + qs : ''}`)
  },
  acknowledge: (alertId: number) =>
    req<{ alert: Alert }>(`/alerts/${alertId}/acknowledge`, { method: 'POST' }),
  mcpServers: (deviceId: string) =>
    req<{ servers: McpServer[] }>(`/devices/${encodeURIComponent(deviceId)}/mcp/servers`),
  addMcpServer: (deviceId: string, body: McpServerInput) =>
    req<{ server: McpServer }>(`/devices/${encodeURIComponent(deviceId)}/mcp/servers`, { method: 'POST', body: JSON.stringify(body) }),
  deleteMcpServer: (serverId: number) => req<void>(`/mcp/servers/${serverId}`, { method: 'DELETE' }),
  refreshMcpServer: (serverId: number) => req<{ server: McpServer }>(`/mcp/servers/${serverId}/refresh`, { method: 'POST' }),
  patchMcpTool: (toolId: number, patch: { enabled?: boolean; is_action?: boolean }) =>
    req<{ tool: McpTool }>(`/mcp/tools/${toolId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  pushRegister: (token: string, platform: 'android' | 'ios') =>
    req<{ push_enabled: boolean }>('/push/register', { method: 'POST', body: JSON.stringify({ token, platform }) }),
  pushUnregister: (token: string) =>
    req<void>('/push/register', { method: 'DELETE', body: JSON.stringify({ token }) }),
}
