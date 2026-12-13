/**
 * Hand-encoded ESP-IDF provisioning protobufs (protocomm session.proto / sec1.proto /
 * constants.proto, wifi_provisioning wifi_config.proto / wifi_scan.proto / wifi_constants.proto).
 * Field numbers mirror ESP-IDF v5.5.
 */
import { PbMessage, PbWriter } from './pb'

/** constants.proto Status */
export const Status = {
  Success: 0,
  InvalidSecScheme: 1,
  InvalidProto: 2,
  TooManySessions: 3,
  InvalidArgument: 4,
  InternalError: 5,
  CryptoError: 6,
  InvalidSession: 7,
} as const

const SEC_SCHEME_1 = 1

/* ---------- session.proto / sec1.proto ---------- */
// SessionData { sec_ver = 2; sec1 = 11 }
// Sec1Payload { msg = 1; sc0 = 20; sr0 = 21; sc1 = 22; sr1 = 23 }
// SessionCmd0 { client_pubkey = 1 }  SessionResp0 { status = 1; device_pubkey = 2; device_random = 3 }
// SessionCmd1 { client_verify_data = 2 }  SessionResp1 { status = 1; device_verify_data = 3 }
export const Sec1Msg = {
  Command0: 0,
  Response0: 1,
  Command1: 2,
  Response1: 3,
} as const

function sessionData(sec1: PbWriter): Uint8Array {
  return new PbWriter().int(2, SEC_SCHEME_1).msg(11, sec1).finish()
}

export function encodeSessionCmd0(clientPubkey: Uint8Array): Uint8Array {
  return sessionData(new PbWriter().int(1, Sec1Msg.Command0).msg(20, new PbWriter().bytes(1, clientPubkey)))
}

export function encodeSessionCmd1(clientVerify: Uint8Array): Uint8Array {
  return sessionData(new PbWriter().int(1, Sec1Msg.Command1).msg(22, new PbWriter().bytes(2, clientVerify)))
}

export function encodeSessionResp0(status: number, devicePubkey: Uint8Array, deviceRandom: Uint8Array): Uint8Array {
  return sessionData(
    new PbWriter().int(1, Sec1Msg.Response0).msg(21, new PbWriter().int(1, status).bytes(2, devicePubkey).bytes(3, deviceRandom)),
  )
}

export function encodeSessionResp1(status: number, deviceVerify: Uint8Array): Uint8Array {
  return sessionData(new PbWriter().int(1, Sec1Msg.Response1).msg(23, new PbWriter().int(1, status).bytes(3, deviceVerify)))
}

export interface Sec1Decoded {
  secVer: number
  msg: number
  clientPubkey?: Uint8Array
  clientVerify?: Uint8Array
  status?: number
  devicePubkey?: Uint8Array
  deviceRandom?: Uint8Array
  deviceVerify?: Uint8Array
}

export function decodeSessionData(buf: Uint8Array): Sec1Decoded {
  const sd = new PbMessage(buf)
  const p = sd.msg(11) ?? new PbMessage(new Uint8Array(0))
  const r: Sec1Decoded = { secVer: sd.uint(2), msg: p.uint(1) }
  const sc0 = p.msg(20)
  if (sc0) r.clientPubkey = sc0.bytes(1)
  const sr0 = p.msg(21)
  if (sr0)
    Object.assign(r, {
      status: sr0.uint(1),
      devicePubkey: sr0.bytes(2),
      deviceRandom: sr0.bytes(3),
    })
  const sc1 = p.msg(22)
  if (sc1) r.clientVerify = sc1.bytes(2)
  const sr1 = p.msg(23)
  if (sr1) Object.assign(r, { status: sr1.uint(1), deviceVerify: sr1.bytes(3) })
  return r
}

/* ---------- wifi_config.proto ---------- */
// WiFiConfigPayload { msg = 1; cmd_get_status = 10; resp_get_status = 11; cmd_set_config = 12;
//   resp_set_config = 13; cmd_apply_config = 14; resp_apply_config = 15 }
// CmdSetConfig { ssid = 1 (bytes); passphrase = 2 (bytes); bssid = 3; channel = 4 }
// RespGetStatus { status = 1; sta_state = 2; fail_reason = 10; connected = 11; attempt_failed = 12 }
export const WifiConfigMsg = {
  CmdGetStatus: 0,
  RespGetStatus: 1,
  CmdSetConfig: 2,
  RespSetConfig: 3,
  CmdApplyConfig: 4,
  RespApplyConfig: 5,
} as const
/** wifi_constants.proto WifiStationState */
export const StaState = {
  Connected: 0,
  Connecting: 1,
  Disconnected: 2,
  ConnectionFailed: 3,
} as const
/** wifi_constants.proto WifiConnectFailedReason */
export const FailReason = { AuthError: 0, NetworkNotFound: 1 } as const

const utf8 = new TextEncoder()
const fromUtf8 = new TextDecoder()

export function encodeGetStatus(): Uint8Array {
  return new PbWriter().int(1, WifiConfigMsg.CmdGetStatus).msg(10, new PbWriter()).finish()
}

export function encodeSetConfig(ssid: string, passphrase: string): Uint8Array {
  return new PbWriter()
    .int(1, WifiConfigMsg.CmdSetConfig)
    .msg(12, new PbWriter().bytes(1, utf8.encode(ssid)).bytes(2, utf8.encode(passphrase)))
    .finish()
}

export function encodeApplyConfig(): Uint8Array {
  return new PbWriter().int(1, WifiConfigMsg.CmdApplyConfig).msg(14, new PbWriter()).finish()
}

export interface WifiStatus {
  status: number
  state: number
  /** set only when state is ConnectionFailed */
  failReason?: number
  ip?: string
  attemptsRemaining?: number
}

export interface WifiConfigDecoded {
  msg: number
  status?: number
  wifi?: WifiStatus
  setConfig?: { ssid: string; passphrase: string }
}

export function decodeWifiConfig(buf: Uint8Array): WifiConfigDecoded {
  const m = new PbMessage(buf)
  const r: WifiConfigDecoded = { msg: m.uint(1) }
  const gs = m.msg(11)
  if (gs) {
    const w: WifiStatus = { status: gs.uint(1), state: gs.uint(2) }
    if (gs.has(10)) w.failReason = gs.uint(10)
    const c = gs.msg(11)
    if (c) w.ip = fromUtf8.decode(c.bytes(1))
    const af = gs.msg(12)
    if (af) w.attemptsRemaining = af.uint(1)
    r.status = w.status
    r.wifi = w
  }
  const sc = m.msg(12)
  if (sc)
    r.setConfig = {
      ssid: fromUtf8.decode(sc.bytes(1)),
      passphrase: fromUtf8.decode(sc.bytes(2)),
    }
  for (const no of [13, 15]) {
    const s = m.msg(no)
    if (s) r.status = s.uint(1)
  }
  return r
}

/** Device-side encoders (used by the simulated watch in tests). */
export function encodeRespStatus(msg: 3 | 5, status: number): Uint8Array {
  return new PbWriter()
    .int(1, msg)
    .msg(msg === 3 ? 13 : 15, new PbWriter().int(1, status))
    .finish()
}

export function encodeRespGetStatus(w: WifiStatus): Uint8Array {
  const g = new PbWriter().int(1, w.status).int(2, w.state)
  if (w.failReason !== undefined) g.int(10, w.failReason, true)
  else if (w.ip !== undefined) g.msg(11, new PbWriter().bytes(1, utf8.encode(w.ip)))
  return new PbWriter().int(1, WifiConfigMsg.RespGetStatus).msg(11, g).finish()
}

/* ---------- wifi_scan.proto ---------- */
// WiFiScanPayload { msg = 1; status = 2; cmd_scan_start = 10; resp_scan_start = 11; cmd_scan_status = 12;
//   resp_scan_status = 13; cmd_scan_result = 14; resp_scan_result = 15 }
// CmdScanStart { blocking = 1; passive = 2; group_channels = 3; period_ms = 4 }
// RespScanStatus { scan_finished = 1; result_count = 2 }  CmdScanResult { start_index = 1; count = 2 }
// RespScanResult { repeated WiFiScanResult entries = 1 }
// WiFiScanResult { ssid = 1 (bytes); channel = 2; rssi = 3 (int32); bssid = 4; auth = 5 }
export const ScanMsg = {
  CmdScanStart: 0,
  RespScanStart: 1,
  CmdScanStatus: 2,
  RespScanStatus: 3,
  CmdScanResult: 4,
  RespScanResult: 5,
} as const
/** wifi_constants.proto WifiAuthMode (0 = Open) */
export const AUTH_OPEN = 0

export interface WifiNetwork {
  ssid: string
  channel: number
  rssi: number
  auth: number
}

export function encodeScanStart(blocking = true, periodMs = 120): Uint8Array {
  return new PbWriter().int(1, ScanMsg.CmdScanStart).msg(10, new PbWriter().int(1, blocking).int(4, periodMs)).finish()
}

export function encodeScanStatus(): Uint8Array {
  return new PbWriter().int(1, ScanMsg.CmdScanStatus).msg(12, new PbWriter()).finish()
}

export function encodeScanResult(startIndex: number, count: number): Uint8Array {
  return new PbWriter().int(1, ScanMsg.CmdScanResult).msg(14, new PbWriter().int(1, startIndex).int(2, count)).finish()
}

export interface ScanDecoded {
  msg: number
  status: number
  finished?: boolean
  count?: number
  start?: { startIndex: number; count: number }
  entries?: WifiNetwork[]
}

export function decodeScan(buf: Uint8Array): ScanDecoded {
  const m = new PbMessage(buf)
  const r: ScanDecoded = { msg: m.uint(1), status: m.uint(2) }
  const st = m.msg(13)
  if (st) Object.assign(r, { finished: st.bool(1), count: st.uint(2) })
  const cr = m.msg(14)
  if (cr) r.start = { startIndex: cr.uint(1), count: cr.uint(2) }
  const rr = m.msg(15)
  if (rr)
    r.entries = rr.msgs(1).map((e) => ({
      ssid: fromUtf8.decode(e.bytes(1)),
      channel: e.uint(2),
      rssi: e.int32(3),
      auth: e.uint(5),
    }))
  return r
}

/** Device-side encoders (tests). */
export function encodeRespScanStart(status = 0): Uint8Array {
  return new PbWriter().int(1, ScanMsg.RespScanStart).int(2, status).msg(11, new PbWriter()).finish()
}

export function encodeRespScanStatus(finished: boolean, count: number): Uint8Array {
  return new PbWriter().int(1, ScanMsg.RespScanStatus).msg(13, new PbWriter().int(1, finished).int(2, count)).finish()
}

export function encodeRespScanResult(entries: WifiNetwork[]): Uint8Array {
  const rr = new PbWriter()
  for (const e of entries) rr.msg(1, new PbWriter().bytes(1, utf8.encode(e.ssid)).int(2, e.channel).int(3, e.rssi).int(5, e.auth))
  return new PbWriter().int(1, ScanMsg.RespScanResult).msg(15, rr).finish()
}
