import i18n from '../i18n'
import { apiUrl, getToken, isNative, setToken } from './platform'
import type { Alert, Caregiver, Device, DeviceEvent, Language, McpServer, McpServerInput, McpTool, Vitals, VoiceExchange } from '../types'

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

export const api = {
  login: async (email: string, password: string) => {
    const body = isNative ? { email, password, client: 'native' } : { email, password }
    const r = await req<{ caregiver: Caregiver; token?: string }>('/auth/login', { method: 'POST', body: JSON.stringify(body) })
    if (r.token) setToken(r.token)
    return { caregiver: r.caregiver }
  },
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
  events: (id: string, limit = 50) =>
    req<{ events: DeviceEvent[] }>(`/devices/${encodeURIComponent(id)}/events?limit=${limit}`),
  alerts: (id: string, limit = 50) =>
    req<{ alerts: Alert[] }>(`/devices/${encodeURIComponent(id)}/alerts?limit=${limit}`),
  voice: (id: string, limit = 20) =>
    req<{ exchanges: VoiceExchange[] }>(`/devices/${encodeURIComponent(id)}/voice?limit=${limit}`),
  vitals: (id: string, limit = 50) =>
    req<{ vitals: Vitals[] }>(`/devices/${encodeURIComponent(id)}/vitals?limit=${limit}`),
  patchDevice: (id: string, patch: { language: Language }) =>
    req<{ device: Device }>(`/devices/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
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
