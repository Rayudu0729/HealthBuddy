/**
 * Polling steps of the Bluetooth setup, kept free of UI and BLE so they can be unit tested.
 */
import type { BinduPairStatus, EspProvClient } from './client'
import { FailReason, StaState } from './messages'

export type Prov = Pick<EspProvClient, 'setWifiConfig' | 'applyWifiConfig' | 'wifiStatus' | 'binduPair'>

export interface PollOpts {
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  pollMs?: number
  timeoutMs?: number
  /** stop early (component unmounted / user cancelled) */
  cancelled?: () => boolean
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export type WifiResult =
  | { ok: true; ip?: string }
  | {
      ok: false
      reason: 'auth' | 'not-found' | 'failed' | 'timeout' | 'cancelled'
    }

/** Sends the credentials, applies them and polls prov-config status (~2 s) until connected or failed. */
export async function connectWifi(p: Prov, ssid: string, password: string, o: PollOpts = {}): Promise<WifiResult> {
  const sleep = o.sleep ?? realSleep
  const now = o.now ?? Date.now
  const deadline = now() + (o.timeoutMs ?? 60_000)
  await p.setWifiConfig(ssid, password)
  await p.applyWifiConfig()
  for (;;) {
    await sleep(o.pollMs ?? 2000)
    if (o.cancelled?.()) return { ok: false, reason: 'cancelled' }
    const s = await p.wifiStatus()
    if (s.state === StaState.Connected) return { ok: true, ip: s.ip }
    if (s.state === StaState.ConnectionFailed || s.state === StaState.Disconnected) {
      if (s.failReason === FailReason.AuthError) return { ok: false, reason: 'auth' }
      if (s.failReason === FailReason.NetworkNotFound) return { ok: false, reason: 'not-found' }
      if (s.state === StaState.ConnectionFailed) return { ok: false, reason: 'failed' }
    }
    if (now() >= deadline) return { ok: false, reason: 'timeout' }
  }
}

export interface PairOutcome<D> {
  device: D
  /** true once the watch itself reported "paired"; false when only the server confirmed */
  confirmed: boolean
}

export class PairFlowError extends Error {
  readonly kind: 'watch-error' | 'timeout' | 'lost' | 'cancelled'
  /** last error from the pairing API, when that is why we gave up */
  readonly cause?: unknown
  constructor(kind: PairFlowError['kind'], cause?: unknown) {
    super(kind)
    this.kind = kind
    this.cause = cause
  }
}

/**
 * Polls bindu-pair; when the watch shows a pairing code, calls `pair(code)` (the existing
 * POST /devices/pair) once per distinct code, then keeps polling until the watch says "paired".
 * After the server accepted the code, a timeout or a lost BLE link still counts as success
 * (confirmed: false): the watch is linked server-side and picks it up on its next check-in.
 */
export async function waitForPairing<D>(
  p: Prov,
  pair: (code: string) => Promise<D>,
  o: PollOpts & { onStatus?: (s: BinduPairStatus) => void } = {},
): Promise<PairOutcome<D>> {
  const sleep = o.sleep ?? realSleep
  const now = o.now ?? Date.now
  const deadline = now() + (o.timeoutMs ?? 120_000)
  let device: D | undefined
  let tried: string | undefined
  let lastErr: unknown
  for (;;) {
    if (o.cancelled?.()) throw new PairFlowError('cancelled')
    let s: BinduPairStatus
    try {
      s = await p.binduPair()
    } catch (e) {
      if (device !== undefined) return { device, confirmed: false }
      throw new PairFlowError('lost', e)
    }
    o.onStatus?.(s)
    if (s.pair === 'paired' && device !== undefined) return { device, confirmed: true }
    if (s.pair === 'error' && device === undefined) throw new PairFlowError('watch-error', lastErr)
    if (s.pair === 'code' && s.code && device === undefined && s.code !== tried) {
      tried = s.code
      try {
        device = await pair(s.code)
      } catch (e) {
        lastErr = e
      }
    }
    if (now() >= deadline) {
      if (device !== undefined) return { device, confirmed: false }
      throw new PairFlowError('timeout', lastErr)
    }
    await sleep(o.pollMs ?? 2000)
  }
}
