import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import i18n from './i18n'
import { api } from './lib/api'
import { notifyAlert } from './lib/notifications'
import { isNative, streamUrl } from './lib/platform'
import type { Alert, CallNotice, Device, DeviceEvent, LocationFix, LocationState, Vitals, VoiceExchange } from './types'

export type Connection = 'connected' | 'reconnecting' | 'offline'

interface LiveCtx {
  devices: Device[]
  events: DeviceEvent[]
  alerts: Alert[]
  voices: VoiceExchange[]
  /** vitals readings of all devices (uncalibrated demo readings) */
  vitals: Vitals[]
  /** on-demand location fixes of all devices (Locate now / tracking) */
  fixes: LocationFix[]
  /** device id -> locate / tracking state */
  locationStates: Record<string, LocationState>
  /** device id -> device-initiated call that is ringing right now */
  incomingCalls: Record<string, CallNotice>
  loaded: boolean
  error: string | null
  connection: Connection
  refresh: () => Promise<void>
  upsertAlert: (a: Alert) => void
  upsertDevice: (d: Device) => void
  setLocationState: (s: LocationState) => void
}

const Ctx = createContext<LiveCtx | null>(null)

export function upsertById<T extends { id: number | string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id)
  if (i === -1) return [item, ...list]
  const next = list.slice()
  next[i] = item
  return next
}

/** Most events / vitals kept per watch: the pages show 50, so a page left open for days must not keep them all. */
export const MAX_PER_DEVICE = 200

/** upsertById, then drops the oldest entries of that watch above MAX_PER_DEVICE (lists are newest first). */
export function upsertCapped<T extends { id: number | string; device_id: string }>(list: T[], item: T): T[] {
  const next = upsertById(list, item)
  let n = 0
  return next.filter((x) => x.device_id !== item.device_id || ++n <= MAX_PER_DEVICE)
}

function parse<T>(m: Event): T | null {
  try {
    return JSON.parse((m as MessageEvent).data as string) as T
  } catch {
    return null
  }
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const [devices, setDevices] = useState<Device[]>([])
  const [events, setEvents] = useState<DeviceEvent[]>([])
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [voices, setVoices] = useState<VoiceExchange[]>([])
  const [vitals, setVitals] = useState<Vitals[]>([])
  const [fixes, setFixes] = useState<LocationFix[]>([])
  const [locationStates, setLocationStates] = useState<Record<string, LocationState>>({})
  const [incomingCalls, setIncomingCalls] = useState<Record<string, CallNotice>>({})
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [connection, setConnection] = useState<Connection>('reconnecting')
  const seq = useRef(0)
  const devicesRef = useRef<Device[]>([])
  useEffect(() => {
    devicesRef.current = devices
  }, [devices])

  const refresh = useCallback(async () => {
    const my = ++seq.current
    try {
      const { devices: ds } = await api.devices()
      const per = await Promise.all(
        ds.map(async (d) => {
          const [e, a, v, vt, l] = await Promise.all([
            api.events(d.id),
            api.alerts(d.id),
            api.voice(d.id).catch(() => ({ exchanges: [] as VoiceExchange[] })),
            api.vitals(d.id).catch(() => ({ vitals: [] as Vitals[] })),
            api.location(d.id).catch(() => null),
          ])
          return { e: e.events, a: a.alerts, v: v.exchanges, vt: vt.vitals, l }
        }),
      )
      if (my !== seq.current) return
      setDevices(ds)
      setEvents(per.flatMap((p) => p.e))
      setAlerts(per.flatMap((p) => p.a))
      setVoices(per.flatMap((p) => p.v))
      setVitals(per.flatMap((p) => p.vt))
      setFixes(per.flatMap((p) => p.l?.fixes ?? []))
      setLocationStates(Object.fromEntries(per.flatMap((p) => (p.l ? [[p.l.state.device_id, p.l.state]] : []))))
      setError(null)
      setLoaded(true)
    } catch (e) {
      if (my !== seq.current) return
      setError(e instanceof Error ? e.message : i18n.t('common.loadFailed'))
      setLoaded(true)
    }
  }, [])

  useEffect(() => {
    let es: EventSource
    let retry: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const connect = () => {
      es = new EventSource(streamUrl(), { withCredentials: !isNative })
      es.onopen = () => {
        setConnection('connected')
        void refresh()
      }
      // The browser retries on its own while CONNECTING; a non-200 reply (e.g. proxy 502
      // while the API restarts) closes the stream for good, so reconnect manually.
      es.onerror = () => {
        if (es.readyState !== EventSource.CLOSED) return setConnection('reconnecting')
        setConnection('offline')
        if (!stopped) retry = setTimeout(connect, 5000)
      }
      listen(es)
    }
    const listen = (es: EventSource) => {
    es.addEventListener('device', (m) => {
      const d = parse<Device>(m)
      if (d) setDevices((l) => upsertById(l, d))
    })
    es.addEventListener('event', (m) => {
      const e = parse<DeviceEvent>(m)
      if (e) setEvents((l) => upsertCapped(l, e))
    })
    es.addEventListener('alert', (m) => {
      const a = parse<Alert>(m)
      if (!a) return
      setAlerts((l) => upsertById(l, a))
      notifyAlert(a, devicesRef.current.find((d) => d.id === a.device_id)?.name)
    })
    es.addEventListener('voice', (m) => {
      const v = parse<VoiceExchange>(m)
      if (v) setVoices((l) => upsertById(l, v))
    })
    es.addEventListener('vitals', (m) => {
      const v = parse<Vitals>(m)
      if (v) setVitals((l) => upsertCapped(l, v))
    })
    es.addEventListener('location', (m) => {
      const f = parse<LocationFix>(m)
      if (f) setFixes((l) => upsertById(l, f).slice(0, 500))
    })
    es.addEventListener('location_state', (m) => {
      const st = parse<LocationState>(m)
      if (st) setLocationStates((cur) => ({ ...cur, [st.device_id]: st }))
    })
    es.addEventListener('call', (m) => {
      const c = parse<CallNotice>(m)
      if (!c) return
      setIncomingCalls((cur) => {
        const next = { ...cur }
        if (c.state === 'ringing' && c.initiator === 'device') next[c.device_id] = c
        else delete next[c.device_id]
        return next
      })
    })
    }
    connect()
    return () => {
      stopped = true
      clearTimeout(retry)
      es.close()
    }
  }, [refresh])

  const upsertAlert = useCallback((a: Alert) => setAlerts((l) => upsertById(l, a)), [])
  const upsertDevice = useCallback((d: Device) => setDevices((l) => upsertById(l, d)), [])
  const setLocationState = useCallback((st: LocationState) => setLocationStates((cur) => ({ ...cur, [st.device_id]: st })), [])

  const value = useMemo(
    () => ({ devices, events, alerts, voices, vitals, fixes, locationStates, incomingCalls, loaded, error, connection, refresh, upsertAlert, upsertDevice, setLocationState }),
    [devices, events, alerts, voices, vitals, fixes, locationStates, incomingCalls, loaded, error, connection, refresh, upsertAlert, upsertDevice, setLocationState],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useLive(): LiveCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useLive outside LiveProvider')
  return c
}
