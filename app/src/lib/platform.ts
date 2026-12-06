import { Capacitor } from '@capacitor/core'

/**
 * Web vs native (Capacitor) differences in one place.
 * Web: same origin as the page, session cookie. Native: API at VITE_API_BASE (baked in at build
 * time), bearer token from POST /auth/login {client:'native'} kept in localStorage.
 */
export const isNative = Capacitor.isNativePlatform()

/** '' on the web (same origin); e.g. 'https://bindu.example.com' in the native app. */
export const API_BASE = isNative ? (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '') : ''

const TOKEN_KEY = 'bindu.token'

export function getToken(): string | null {
  if (!isNative) return null
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* storage unavailable: the user signs in again next launch */
  }
}

/** Absolute (native) or same-origin (web) URL of an /api/v1 path. */
export function apiUrl(path: string, base = API_BASE): string {
  return `${base}/api/v1${path}`
}

/** SSE URL. EventSource can't send headers, so the native app passes its token as ?access_token=. */
export function streamUrl(base = API_BASE, token = getToken()): string {
  return token ? `${apiUrl('/stream', base)}?access_token=${encodeURIComponent(token)}` : apiUrl('/stream', base)
}

/** ws(s):// origin for the call WebSocket: from `base` when set (native), else the page location. */
export function wsOrigin(base: string, loc: Pick<Location, 'protocol' | 'host'>): string {
  if (base) return base.replace(/^http/, 'ws')
  return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}`
}
