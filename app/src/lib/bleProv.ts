/**
 * Native-only BLE transport for ESP-IDF provisioning (@capacitor-community/bluetooth-le).
 * Endpoint names are mapped to characteristics through each characteristic's user description
 * descriptor (0x2901), as protocomm_ble / Espressif's apps do; the 16-bit-in-bytes-12..13 UUID
 * scheme of wifi_prov_mgr is only a fallback when descriptors can't be read.
 */
import { BleClient, type BleService } from '@capacitor-community/bluetooth-le'
import { Capacitor } from '@capacitor/core'
import type { ProvTransport } from './espprov'

export const WATCH_NAME_PREFIX = 'BINDU_'
const WATCH_NAME_RE = /^BINDU_[0-9A-F]{6}$/i
const USER_DESC = '00002901-0000-1000-8000-00805f9b34fb'
/** ESP-IDF wifi_prov_scheme_ble default service UUID and the custom one used in Espressif's example. */
export const KNOWN_PROV_SERVICES = ['1775244d-6b43-439b-877c-060f2d9bed07', '021a9004-0382-4aea-bff4-6b3f1c5adfb4']
/** wifi_prov_mgr endpoint UUIDs (bytes 12..13 of the service UUID); bindu-pair assumed to be the first custom one. */
const FALLBACK_16: Record<string, string> = {
  ff4f: 'prov-ctrl',
  ff50: 'prov-scan',
  ff51: 'prov-session',
  ff52: 'prov-config',
  ff53: 'proto-ver',
  ff54: 'bindu-pair',
}

export type BleErrorKind = 'unsupported' | 'permission' | 'off' | 'not-found' | 'connect' | 'not-bindu'

export class BleSetupError extends Error {
  readonly kind: BleErrorKind
  constructor(kind: BleErrorKind, message: string = kind) {
    super(message)
    this.kind = kind
  }
}

export interface FoundWatch {
  deviceId: string
  name: string
  rssi?: number
}

let initialized = false

/** Initializes BLE (asks for permissions) and makes sure the adapter is on. */
export async function ensureBle(): Promise<void> {
  if (!Capacitor.isNativePlatform()) throw new BleSetupError('unsupported')
  if (!initialized) {
    try {
      await BleClient.initialize({ androidNeverForLocation: true })
      initialized = true
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      throw new BleSetupError(/unsupported|not available/i.test(msg) ? 'unsupported' : 'permission', msg)
    }
  }
  let on = await BleClient.isEnabled().catch(() => false)
  if (!on && Capacitor.getPlatform() === 'android') {
    await BleClient.requestEnable().catch(() => {})
    on = await BleClient.isEnabled().catch(() => false)
  }
  if (!on) throw new BleSetupError('off')
}

/** Scans for BINDU_xxxxxx watches for `ms`, reporting each one once (updated RSSI on repeat). */
export async function scanWatches(onFound: (w: FoundWatch) => void, ms = 8000): Promise<void> {
  await ensureBle()
  try {
    await BleClient.requestLEScan({ namePrefix: WATCH_NAME_PREFIX }, (r) => {
      const name = r.localName ?? r.device.name ?? ''
      if (WATCH_NAME_RE.test(name))
        onFound({
          deviceId: r.device.deviceId,
          name: name.toUpperCase(),
          rssi: r.rssi,
        })
    })
  } catch (e) {
    throw new BleSetupError('permission', e instanceof Error ? e.message : String(e))
  }
  await new Promise((r) => setTimeout(r, ms))
  await BleClient.stopLEScan().catch(() => {})
}

export async function stopScan(): Promise<void> {
  await BleClient.stopLEScan().catch(() => {})
}

const shortId = (uuid: string) => uuid.toLowerCase().slice(4, 8)

/** Finds the provisioning service and its endpoint-name -> characteristic map. */
async function mapEndpoints(deviceId: string, services: BleService[]): Promise<{ service: string; chars: Map<string, string> }> {
  const dec = new TextDecoder()
  for (const s of services) {
    const chars = new Map<string, string>()
    for (const c of s.characteristics) {
      if (!c.descriptors.some((d) => d.uuid.toLowerCase() === USER_DESC)) continue
      try {
        const v = await BleClient.readDescriptor(deviceId, s.uuid, c.uuid, USER_DESC)
        const name = dec.decode(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).replace(/\0+$/, '')
        if (name) chars.set(name, c.uuid)
      } catch {
        /* unreadable descriptor: try the UUID fallback below */
      }
    }
    if (chars.has('prov-session')) return { service: s.uuid, chars }
  }
  for (const s of services) {
    if (!KNOWN_PROV_SERVICES.includes(s.uuid.toLowerCase())) continue
    const chars = new Map<string, string>()
    for (const c of s.characteristics) {
      const name = FALLBACK_16[shortId(c.uuid)]
      if (name) chars.set(name, c.uuid)
    }
    if (chars.has('prov-session')) return { service: s.uuid, chars }
  }
  throw new BleSetupError('not-bindu', 'No provisioning service on this device')
}

export interface WatchLink extends ProvTransport {
  readonly deviceId: string
  disconnect(): Promise<void>
}

/** Connects and maps endpoints. `onDisconnect` fires when the watch drops the link. */
export async function connectWatch(deviceId: string, onDisconnect?: () => void): Promise<WatchLink> {
  await ensureBle()
  try {
    await BleClient.connect(deviceId, () => onDisconnect?.(), {
      timeout: 15_000,
    })
  } catch (e) {
    throw new BleSetupError('connect', e instanceof Error ? e.message : String(e))
  }
  let map: { service: string; chars: Map<string, string> }
  try {
    map = await mapEndpoints(deviceId, await BleClient.getServices(deviceId))
  } catch (e) {
    await BleClient.disconnect(deviceId).catch(() => {})
    throw e instanceof BleSetupError ? e : new BleSetupError('connect', String(e))
  }
  // protocomm keeps one response per characteristic: serialize write+read pairs
  let chain: Promise<unknown> = Promise.resolve()
  const send = (endpoint: string, data: Uint8Array): Promise<Uint8Array> => {
    const run = async () => {
      const ch = map.chars.get(endpoint)
      if (!ch) throw new Error(`Watch has no ${endpoint} endpoint`)
      await BleClient.write(deviceId, map.service, ch, new DataView(data.buffer, data.byteOffset, data.byteLength), { timeout: 10_000 })
      const v = await BleClient.read(deviceId, map.service, ch, {
        timeout: 10_000,
      })
      return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))
    }
    const p = chain.then(run, run)
    chain = p.catch(() => {})
    return p
  }
  return {
    deviceId,
    send,
    disconnect: () => BleClient.disconnect(deviceId).catch(() => {}),
  }
}
