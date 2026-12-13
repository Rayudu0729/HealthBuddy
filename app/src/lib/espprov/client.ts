/**
 * Transport-agnostic ESP-IDF provisioning client (wifi_provisioning manager endpoints) plus the
 * Bindu `bindu-pair` custom endpoint. A transport sends one request to a named endpoint and
 * returns the response bytes (BLE: write the characteristic, then read it back).
 */
import {
  decodeScan,
  decodeWifiConfig,
  encodeApplyConfig,
  encodeGetStatus,
  encodeScanResult,
  encodeScanStart,
  encodeScanStatus,
  encodeSetConfig,
  Status,
  type WifiNetwork,
  type WifiStatus,
} from './messages'
import { Security1Client, SessionError } from './security1'

export interface ProvTransport {
  send(endpoint: string, data: Uint8Array): Promise<Uint8Array>
}

export const EP = {
  version: 'proto-ver',
  session: 'prov-session',
  scan: 'prov-scan',
  config: 'prov-config',
  pair: 'bindu-pair',
} as const

export type ProvErrorKind = 'pop' | 'protocol' | 'status' | 'transport'

export class ProvError extends Error {
  readonly kind: ProvErrorKind
  constructor(kind: ProvErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

export interface BinduPairStatus {
  wifi: 'idle' | 'connecting' | 'connected' | 'failed'
  pair: 'none' | 'code' | 'paired' | 'error'
  code?: string
  expires_in?: number
}

export interface ProtoVersion {
  ver?: string
  secVer?: number
  caps: string[]
}

const enc = new TextEncoder()
const dec = new TextDecoder()

/** Parses the bindu-pair JSON; throws ProvError('protocol') on anything unexpected. */
export function parseBinduPair(text: string): BinduPairStatus {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    throw new ProvError('protocol', 'bindu-pair: invalid JSON')
  }
  const o = j as Record<string, unknown>
  const wifi = o?.wifi
  const pair = o?.pair
  if (
    !['idle', 'connecting', 'connected', 'failed'].includes(wifi as string) ||
    !['none', 'code', 'paired', 'error'].includes(pair as string)
  )
    throw new ProvError('protocol', 'bindu-pair: unexpected fields')
  const r: BinduPairStatus = {
    wifi: wifi as BinduPairStatus['wifi'],
    pair: pair as BinduPairStatus['pair'],
  }
  if (r.pair === 'code') {
    if (typeof o.code !== 'string' || !/^\d{6}$/.test(o.code)) throw new ProvError('protocol', 'bindu-pair: bad code')
    r.code = o.code
    if (typeof o.expires_in === 'number') r.expires_in = o.expires_in
  }
  return r
}

export class EspProvClient {
  private sec?: Security1Client

  constructor(private readonly t: ProvTransport) {}

  private async raw(ep: string, data: Uint8Array): Promise<Uint8Array> {
    try {
      return await this.t.send(ep, data)
    } catch (e) {
      throw new ProvError('transport', e instanceof Error ? e.message : String(e))
    }
  }

  /** Encrypted request on an established session. */
  private async call(ep: string, data: Uint8Array): Promise<Uint8Array> {
    if (!this.sec?.ready) throw new ProvError('protocol', 'No secure session')
    const out = this.sec.encrypt(data)
    const res = await this.raw(ep, out)
    return this.sec.decrypt(res)
  }

  /** proto-ver is plaintext JSON, e.g. {"prov":{"ver":"v1.1","sec_ver":1,"cap":["wifi_scan"]}}. */
  async protoVersion(): Promise<ProtoVersion> {
    const res = await this.raw(EP.version, enc.encode('ESP'))
    try {
      const j = JSON.parse(dec.decode(res)) as {
        prov?: { ver?: string; sec_ver?: number; cap?: string[] }
      }
      return {
        ver: j.prov?.ver,
        secVer: j.prov?.sec_ver,
        caps: Array.isArray(j.prov?.cap) ? j.prov.cap : [],
      }
    } catch {
      return { caps: [] }
    }
  }

  /** Security 1 handshake. Wrong PoP -> ProvError('pop'). The watch drops the link after a failed verify. */
  async startSession(pop: string, secretKey?: Uint8Array): Promise<void> {
    const sec = new Security1Client(pop, secretKey)
    try {
      const cmd1 = sec.resp0(await this.raw(EP.session, sec.cmd0()))
      let resp1: Uint8Array
      try {
        resp1 = await this.raw(EP.session, cmd1)
      } catch {
        // security1.c rejects a mismatched verifier by failing the GATT write
        throw new ProvError('pop', 'Setup code rejected')
      }
      sec.resp1(resp1)
    } catch (e) {
      if (e instanceof SessionError) throw new ProvError(e.kind, e.message)
      throw e
    }
    this.sec = sec
  }

  /** Blocking Wi-Fi scan on the watch; results fetched 4 at a time like Espressif's apps. */
  async scanWifi(): Promise<WifiNetwork[]> {
    const start = decodeScan(await this.call(EP.scan, encodeScanStart(true, 120)))
    if (start.status !== Status.Success) throw new ProvError('status', `scan start status ${start.status}`)
    const st = decodeScan(await this.call(EP.scan, encodeScanStatus()))
    if (st.status !== Status.Success) throw new ProvError('status', `scan status ${st.status}`)
    const total = st.count ?? 0
    const all: WifiNetwork[] = []
    for (let i = 0; i < total; i += 4) {
      const r = decodeScan(await this.call(EP.scan, encodeScanResult(i, Math.min(4, total - i))))
      if (r.status !== Status.Success) throw new ProvError('status', `scan result status ${r.status}`)
      all.push(...(r.entries ?? []))
    }
    return dedupeNetworks(all)
  }

  async setWifiConfig(ssid: string, passphrase: string): Promise<void> {
    const r = decodeWifiConfig(await this.call(EP.config, encodeSetConfig(ssid, passphrase)))
    if (r.status !== Status.Success) throw new ProvError('status', `set config status ${r.status}`)
  }

  async applyWifiConfig(): Promise<void> {
    const r = decodeWifiConfig(await this.call(EP.config, encodeApplyConfig()))
    if (r.status !== Status.Success) throw new ProvError('status', `apply config status ${r.status}`)
  }

  async wifiStatus(): Promise<WifiStatus> {
    const r = decodeWifiConfig(await this.call(EP.config, encodeGetStatus()))
    if (!r.wifi) throw new ProvError('protocol', 'no status in response')
    return r.wifi
  }

  async binduPair(): Promise<BinduPairStatus> {
    return parseBinduPair(dec.decode(await this.call(EP.pair, enc.encode('{}'))))
  }
}

/** Strongest entry per SSID, hidden (empty) SSIDs dropped, strongest first. */
export function dedupeNetworks(list: WifiNetwork[]): WifiNetwork[] {
  const best = new Map<string, WifiNetwork>()
  for (const n of list) {
    if (!n.ssid) continue
    const b = best.get(n.ssid)
    if (!b || n.rssi > b.rssi) best.set(n.ssid, n)
  }
  return [...best.values()].sort((a, b) => b.rssi - a.rssi)
}
