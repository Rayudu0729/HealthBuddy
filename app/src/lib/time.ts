import i18n, { currentLanguage, intlLocale } from '../i18n'
import type { DeviceStatus } from '../types'

export const ONLINE_MS = 2 * 60_000
export const STALE_MS = 10 * 60_000

/** Status computed client-side so it degrades without new messages. */
export function computeStatus(lastSeen: string | null, now: number): DeviceStatus {
  if (!lastSeen) return 'offline'
  const t = Date.parse(lastSeen)
  if (Number.isNaN(t)) return 'offline'
  const age = now - t
  if (age < ONLINE_MS) return 'online'
  if (age < STALE_MS) return 'stale'
  return 'offline'
}

/** Intl formatters are costly to build; keep one per language + kind. */
const cache = new Map<string, unknown>()
function cached<T>(key: string, make: (locale: string) => T): T {
  const lng = currentLanguage()
  const k = `${lng}|${key}`
  if (!cache.has(k)) cache.set(k, make(intlLocale(lng)))
  return cache.get(k) as T
}

const relative = () => cached('rel', (l) => new Intl.RelativeTimeFormat(l, { numeric: 'auto', style: 'long' }))
const dateTime = () => cached('dt', (l) => new Intl.DateTimeFormat(l, { dateStyle: 'medium', timeStyle: 'medium' }))
const integer = () => cached('int', (l) => new Intl.NumberFormat(l, { maximumFractionDigits: 0 }))
const percent = () => cached('pct', (l) => new Intl.NumberFormat(l, { style: 'percent', maximumFractionDigits: 0 }))
const unit = (u: 'second' | 'minute') =>
  cached(`unit-${u}`, (l) => new Intl.NumberFormat(l, { style: 'unit', unit: u, unitDisplay: 'short', maximumFractionDigits: 0 }))

/** "5 seconds ago", "3 minutes ago" … in the current UI language. */
export function timeAgo(iso: string | null, now: number): string {
  if (!iso) return i18n.t('time.noData')
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return i18n.t('time.unknown')
  const s = Math.max(0, Math.floor((now - t) / 1000))
  const rtf = relative()
  if (s < 60) return rtf.format(-s, 'second')
  const m = Math.floor(s / 60)
  if (m < 60) return rtf.format(-m, 'minute')
  const h = Math.floor(m / 60)
  if (h < 48) return rtf.format(-h, 'hour')
  return rtf.format(-Math.floor(h / 24), 'day')
}

export function fmtTime(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : dateTime().format(d)
}

export const fmtInt = (n: number) => integer().format(n)
/** 0–100 -> "42%" in the current language. */
export const fmtPercent = (p: number) => percent().format(p / 100)
/** Age as a short duration: "42 sec" / "3 min". */
export const fmtAge = (s: number) => (s < 60 ? unit('second').format(Math.round(s)) : unit('minute').format(Math.round(s / 60)))

/** yyyy-mm-dd from a date input -> ISO at the start (or end) of that local day; undefined when empty. */
export const dayIso = (d: string, end = false): string | undefined =>
  d ? new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString() : undefined
