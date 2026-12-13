// @vitest-environment node
/// <reference types="node" />
import { createCipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, type Cipheriv, type KeyObject } from 'node:crypto'
import { x25519 } from '@noble/curves/ed25519.js'
import { EspProvClient, ProvError, parseBinduPair, type ProvTransport } from './client'
import { connectWifi, PairFlowError, waitForPairing, type Prov } from './flow'
import {
  decodeScan,
  decodeSessionData,
  decodeWifiConfig,
  encodeApplyConfig,
  encodeGetStatus,
  encodeRespGetStatus,
  encodeRespScanResult,
  encodeRespScanStart,
  encodeRespScanStatus,
  encodeRespStatus,
  encodeScanResult,
  encodeScanStart,
  encodeScanStatus,
  encodeSessionCmd0,
  encodeSessionCmd1,
  encodeSessionResp0,
  encodeSessionResp1,
  encodeSetConfig,
  FailReason,
  ScanMsg,
  StaState,
  WifiConfigMsg,
  type WifiNetwork,
  type WifiStatus,
} from './messages'
import { PbMessage, PbWriter } from './pb'
import { CtrStream, isValidPop, normalizePop, sec1SessionKey } from './security1'

const hex = (s: string) => Uint8Array.from(Buffer.from(s.replace(/\s/g, ''), 'hex'))
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url')

/**
 * Simulated watch, written independently with Node's crypto (OpenSSL X25519 + AES-256-CTR) the way
 * security1.c does it: one CTR context shared by decrypt and encrypt for the whole session.
 */
class FakeWatch implements ProvTransport {
  private priv: KeyObject
  private pub: Uint8Array
  private rand = Uint8Array.from({ length: 16 }, (_, i) => 0xf0 + i) // exercises the counter carry
  private clientPub?: Uint8Array
  private ctr?: Cipheriv
  verified = false
  wifi: WifiStatus = { status: 0, state: StaState.Disconnected }
  config?: { ssid: string; passphrase: string }
  pairQueue: string[] = []
  log: string[] = []
  networks: WifiNetwork[] = [
    { ssid: 'Home', channel: 6, rssi: -48, auth: 3 },
    { ssid: 'Cafe', channel: 1, rssi: -80, auth: 0 },
    { ssid: 'Home', channel: 11, rssi: -70, auth: 3 },
    { ssid: '', channel: 3, rssi: -60, auth: 3 },
    { ssid: 'Neighbour', channel: 9, rssi: -75, auth: 7 },
    { ssid: 'Office', channel: 4, rssi: -90, auth: 4 },
  ]

  constructor(private pop: string) {
    const kp = generateKeyPairSync('x25519')
    this.priv = kp.privateKey
    this.pub = Uint8Array.from(Buffer.from(kp.publicKey.export({ format: 'jwk' }).x!, 'base64url'))
  }

  private crypt(b: Uint8Array): Uint8Array {
    return Uint8Array.from(this.ctr!.update(b))
  }

  async send(ep: string, data: Uint8Array): Promise<Uint8Array> {
    this.log.push(ep)
    if (ep === 'proto-ver') return new TextEncoder().encode('{"prov":{"ver":"v1.1","sec_ver":1,"cap":["wifi_scan"]}}')
    if (ep === 'prov-session') return this.session(data)
    if (!this.verified) throw new Error('GATT error: no session')
    const req = this.crypt(data)
    return this.crypt(this.handle(ep, req))
  }

  private session(data: Uint8Array): Uint8Array {
    const d = decodeSessionData(data)
    if (d.secVer !== 1) throw new Error('bad sec_ver')
    if (d.clientPubkey) {
      this.clientPub = d.clientPubkey
      const peer = createPublicKey({
        key: { kty: 'OKP', crv: 'X25519', x: b64u(d.clientPubkey) },
        format: 'jwk',
      })
      let key = Uint8Array.from(diffieHellman({ privateKey: this.priv, publicKey: peer }))
      const h = createHash('sha256').update(this.pop).digest()
      key = key.map((x, i) => x ^ h[i])
      this.ctr = createCipheriv('aes-256-ctr', key, this.rand)
      return encodeSessionResp0(0, this.pub, this.rand)
    }
    if (d.clientVerify) {
      const check = this.crypt(d.clientVerify)
      if (Buffer.compare(Buffer.from(check), Buffer.from(this.pub)) !== 0) throw new Error('GATT error: key mismatch')
      this.verified = true
      return encodeSessionResp1(0, this.crypt(this.clientPub!))
    }
    throw new Error('bad session msg')
  }

  private handle(ep: string, req: Uint8Array): Uint8Array {
    if (ep === 'prov-scan') {
      const s = decodeScan(req)
      if (s.msg === ScanMsg.CmdScanStart) return encodeRespScanStart()
      if (s.msg === ScanMsg.CmdScanStatus) return encodeRespScanStatus(true, this.networks.length)
      const { startIndex, count } = s.start!
      return encodeRespScanResult(this.networks.slice(startIndex, startIndex + count))
    }
    if (ep === 'prov-config') {
      const c = decodeWifiConfig(req)
      if (c.msg === WifiConfigMsg.CmdSetConfig) {
        this.config = c.setConfig
        return encodeRespStatus(3, 0)
      }
      if (c.msg === WifiConfigMsg.CmdApplyConfig) {
        this.wifi = { status: 0, state: StaState.Connecting }
        return encodeRespStatus(5, 0)
      }
      const w = this.wifi
      if (w.state === StaState.Connecting)
        this.wifi =
          this.config?.passphrase === 'right-pass'
            ? { status: 0, state: StaState.Connected, ip: '192.168.1.20' }
            : {
                status: 0,
                state: StaState.ConnectionFailed,
                failReason: FailReason.AuthError,
              }
      return encodeRespGetStatus(w)
    }
    if (ep === 'bindu-pair') {
      if (new TextDecoder().decode(req) !== '{}') throw new Error('bad pair req')
      return new TextEncoder().encode(this.pairQueue.shift() ?? '{"wifi":"connected","pair":"none"}')
    }
    throw new Error(`unknown endpoint ${ep}`)
  }
}

describe('protobuf', () => {
  it('round-trips varints, negative int32 and nested messages', () => {
    const buf = new PbWriter()
      .int(1, 300)
      .int(2, -48)
      .int(3, 0)
      .bytes(4, new Uint8Array([1, 2]))
      .msg(5, new PbWriter())
      .finish()
    const m = new PbMessage(buf)
    expect(m.uint(1)).toBe(300)
    expect(m.int32(2)).toBe(-48)
    expect(m.has(3)).toBe(false) // proto3 default omitted
    expect([...m.bytes(4)]).toEqual([1, 2])
    expect(m.has(5)).toBe(true) // empty oneof sub-message is still present
    expect(toHex(buf.slice(0, 3))).toBe('08ac02') // 300 = ac 02
  })

  it('skips fixed-width fields and rejects truncated input', () => {
    const m = new PbMessage(hex('0d01020304 110102030405060708 082a 08 07'))
    expect(m.uint(1)).toBe(7) // last value wins
    expect(() => new PbMessage(hex('0a05 0102'))).toThrow()
  })

  it('encodes session Cmd0 exactly like protobuf-c would', () => {
    const pub = new Uint8Array(32).fill(0xaa)
    // SessionData{sec_ver=1 (10 01), sec1 (5a 25) {msg omitted, sc0 (a2 01 22) {client_pubkey (0a 20) ...}}}
    expect(toHex(encodeSessionCmd0(pub))).toBe('1001' + '5a25' + 'a20122' + '0a20' + 'aa'.repeat(32))
    const d = decodeSessionData(encodeSessionCmd1(new Uint8Array(32).fill(1)))
    expect(d).toMatchObject({ secVer: 1, msg: 2 })
    expect(d.clientVerify).toHaveLength(32)
  })

  it('round-trips wifi_config and wifi_scan payloads', () => {
    expect(decodeWifiConfig(encodeSetConfig('Home Wi-Fi', 'pässword')).setConfig).toEqual({ ssid: 'Home Wi-Fi', passphrase: 'pässword' })
    expect(decodeWifiConfig(encodeGetStatus())).toEqual({ msg: 0 })
    expect(decodeWifiConfig(encodeApplyConfig()).msg).toBe(4)
    expect(decodeWifiConfig(encodeRespStatus(3, 4)).status).toBe(4)
    // fail_reason AuthError is 0 but must stay present inside the oneof
    expect(decodeWifiConfig(encodeRespGetStatus({ status: 0, state: 3, failReason: 0 })).wifi).toEqual({
      status: 0,
      state: 3,
      failReason: 0,
    })
    expect(decodeWifiConfig(encodeRespGetStatus({ status: 0, state: 0, ip: '10.0.0.2' })).wifi?.ip).toBe('10.0.0.2')
    expect(decodeScan(encodeScanStart())).toMatchObject({ msg: 0, status: 0 })
    expect(decodeScan(encodeScanStatus()).msg).toBe(2)
    expect(decodeScan(encodeScanResult(4, 2)).start).toEqual({
      startIndex: 4,
      count: 2,
    })
    expect(decodeScan(encodeRespScanStatus(true, 9))).toMatchObject({
      finished: true,
      count: 9,
    })
    const nets = [{ ssid: 'A', channel: 6, rssi: -55, auth: 3 }]
    expect(decodeScan(encodeRespScanResult(nets)).entries).toEqual(nets)
  })
})

describe('security 1', () => {
  it('uses standard X25519 (RFC 7748 section 6.1 vector)', () => {
    const a = hex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a')
    const bPub = hex('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f')
    expect(toHex(x25519.getPublicKey(a))).toBe('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a')
    expect(toHex(x25519.getSharedSecret(a, bPub))).toBe('4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742')
  })

  it('CTR stream matches OpenSSL across message boundaries and counter carry', () => {
    const key = sec1SessionKey(new Uint8Array(32).fill(7), 'ABCD2345')
    const iv = hex('00000000000000000000fffffffffffe')
    const ours = new CtrStream(key, iv)
    const ref = createCipheriv('aes-256-ctr', key, iv)
    for (const n of [5, 32, 1, 17, 40, 3]) {
      const data = Uint8Array.from({ length: n }, (_, i) => i * 13)
      expect(toHex(ours.apply(data))).toBe(Buffer.from(ref.update(data)).toString('hex'))
    }
  })

  it('XORs the shared secret with SHA-256(PoP), none for an empty PoP', () => {
    const shared = new Uint8Array(32)
    expect(toHex(sec1SessionKey(shared, 'abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sec1SessionKey(shared, '')).toEqual(shared)
  })

  it('normalizes and validates setup codes', () => {
    expect(normalizePop(' ab-c d2345 xyz')).toBe('ABCD2345')
    expect(normalizePop('o0i1l')).toBe('') // ambiguous characters are not in the alphabet
    expect(isValidPop('ABCD2345')).toBe(true)
    expect(isValidPop('ABCD234')).toBe(false)
  })

  it('handshakes with the simulated watch and encrypts every later endpoint', async () => {
    const watch = new FakeWatch('K7Q2M9XD')
    const c = new EspProvClient(watch)
    expect(await c.protoVersion()).toEqual({
      ver: 'v1.1',
      secVer: 1,
      caps: ['wifi_scan'],
    })
    await c.startSession('K7Q2M9XD')
    expect(watch.verified).toBe(true)

    const nets = await c.scanWifi()
    expect(nets.map((n) => n.ssid)).toEqual(['Home', 'Neighbour', 'Cafe', 'Office']) // deduped, hidden dropped, by RSSI
    expect(nets[0].rssi).toBe(-48)
    watch.pairQueue.push('{"wifi":"connecting","pair":"code","code":"123456","expires_in":587}')
    expect(await c.binduPair()).toEqual({
      wifi: 'connecting',
      pair: 'code',
      code: '123456',
      expires_in: 587,
    })
  })

  it('reports a wrong setup code as a pop error', async () => {
    const c = new EspProvClient(new FakeWatch('K7Q2M9XD'))
    await expect(c.startSession('K7Q2M9XE')).rejects.toMatchObject({
      kind: 'pop',
    })
    await expect(c.binduPair()).rejects.toBeInstanceOf(ProvError)
  })
})

describe('setup flow', () => {
  const fast = { sleep: async () => {}, pollMs: 0 }

  it('connects Wi-Fi, lets the user retry a wrong password, then pairs automatically', async () => {
    const watch = new FakeWatch('K7Q2M9XD')
    const c = new EspProvClient(watch)
    await c.startSession('K7Q2M9XD')
    expect(await connectWifi(c, 'Home', 'wrong', fast)).toEqual({
      ok: false,
      reason: 'auth',
    })
    expect(await connectWifi(c, 'Home', 'right-pass', fast)).toEqual({
      ok: true,
      ip: '192.168.1.20',
    })
    expect(watch.config).toEqual({ ssid: 'Home', passphrase: 'right-pass' })

    watch.pairQueue.push(
      '{"wifi":"connected","pair":"none"}',
      '{"wifi":"connected","pair":"code","code":"482190","expires_in":600}',
      '{"wifi":"connected","pair":"code","code":"482190","expires_in":598}',
      '{"wifi":"connected","pair":"paired"}',
    )
    const pair = vi.fn(async (code: string) => ({ id: 'bindu-3fa2c1', code }))
    const out = await waitForPairing(c, pair, fast)
    expect(out).toEqual({
      device: { id: 'bindu-3fa2c1', code: '482190' },
      confirmed: true,
    })
    expect(pair).toHaveBeenCalledTimes(1)
  })

  it('counts a server-side pairing as done when the watch never confirms', async () => {
    let t = 0
    const p: Prov = {
      setWifiConfig: vi.fn(),
      applyWifiConfig: vi.fn(),
      wifiStatus: vi.fn(),
      binduPair: vi.fn(async () => ({
        wifi: 'connected' as const,
        pair: 'code' as const,
        code: '111111',
      })),
    }
    const out = await waitForPairing(p, async () => 'dev', {
      ...fast,
      now: () => (t += 1000),
      timeoutMs: 120_000,
    })
    expect(out).toEqual({ device: 'dev', confirmed: false })
  })

  it('gives up with the API error when the code is refused, and on a lost link before pairing', async () => {
    let t = 0
    const p: Prov = {
      setWifiConfig: vi.fn(),
      applyWifiConfig: vi.fn(),
      wifiStatus: vi.fn(),
      binduPair: vi.fn(async () => ({
        wifi: 'connected' as const,
        pair: 'code' as const,
        code: '111111',
      })),
    }
    const apiErr = new Error('Code not found or expired')
    const pair = vi.fn(async () => {
      throw apiErr
    })
    const e = await waitForPairing(p, pair, {
      ...fast,
      now: () => (t += 10_000),
    }).catch((x) => x)
    expect(e).toBeInstanceOf(PairFlowError)
    expect(e).toMatchObject({ kind: 'timeout', cause: apiErr })
    expect(pair).toHaveBeenCalledTimes(1) // same code is not retried

    p.binduPair = vi.fn(async () => {
      throw new Error('disconnected')
    })
    await expect(waitForPairing(p, pair, fast)).rejects.toMatchObject({
      kind: 'lost',
    })
  })

  it('maps a missing network', async () => {
    const p: Prov = {
      setWifiConfig: vi.fn(),
      applyWifiConfig: vi.fn(),
      wifiStatus: vi.fn(async () => ({
        status: 0,
        state: StaState.ConnectionFailed,
        failReason: FailReason.NetworkNotFound,
      })),
      binduPair: vi.fn(),
    }
    expect(await connectWifi(p, 'Gone', 'x', fast)).toEqual({
      ok: false,
      reason: 'not-found',
    })
  })

  it('validates bindu-pair JSON', () => {
    expect(parseBinduPair('{"wifi":"connected","pair":"paired"}')).toEqual({
      wifi: 'connected',
      pair: 'paired',
    })
    expect(() => parseBinduPair('{"wifi":"x","pair":"none"}')).toThrow(ProvError)
    expect(() => parseBinduPair('{"wifi":"idle","pair":"code","code":"12"}')).toThrow(ProvError)
    expect(() => parseBinduPair('nope')).toThrow(ProvError)
  })
})
