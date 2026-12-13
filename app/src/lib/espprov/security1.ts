/**
 * ESP-IDF protocomm Security 1 (components/protocomm/src/security/security1.c), client side:
 * - Cmd0: client sends its X25519 public key; device answers with its public key + 16-byte random.
 * - key = X25519(client_priv, device_pub) XOR SHA-256(PoP) (XOR skipped when PoP is empty).
 * - AES-256-CTR with key and the device random as the initial 128-bit big-endian counter.
 *   ONE keystream is shared by both directions for the whole session (mbedtls nc_off/stream
 *   block), starting at Cmd1: every byte encrypted or decrypted by either side advances it.
 * - Cmd1: client sends encrypt(device_pub); device checks it, answers encrypt(client_pub),
 *   which the client must decrypt back to its own public key.
 */
import { ecb } from '@noble/ciphers/aes.js'
import { x25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { decodeSessionData, encodeSessionCmd0, encodeSessionCmd1, Sec1Msg, Status } from './messages'

export const POP_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const POP_LENGTH = 8

/** Upper-cases and keeps only setup-code characters (case-insensitive input). */
export function normalizePop(s: string): string {
  return [...s.toUpperCase()]
    .filter((c) => POP_ALPHABET.includes(c))
    .join('')
    .slice(0, POP_LENGTH)
}

export function isValidPop(s: string): boolean {
  return s.length === POP_LENGTH && [...s].every((c) => POP_ALPHABET.includes(c))
}

export type SessionErrorKind = 'pop' | 'protocol'

export class SessionError extends Error {
  readonly kind: SessionErrorKind
  constructor(kind: SessionErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

/** 32-byte session key: X25519 shared secret XOR SHA-256(PoP). */
export function sec1SessionKey(shared: Uint8Array, pop: string): Uint8Array {
  const key = Uint8Array.from(shared)
  if (pop) {
    const h = sha256(new TextEncoder().encode(pop))
    for (let i = 0; i < 32; i++) key[i] ^= h[i]
  }
  return key
}

/**
 * Continuous AES-CTR stream, byte-compatible with mbedtls_aes_crypt_ctr (128-bit big-endian
 * counter, keystream offset carried across calls). encrypt == decrypt.
 */
export class CtrStream {
  private readonly key: Uint8Array
  private readonly counter: Uint8Array
  /** unused keystream bytes from the last block (mbedtls stream_block + nc_off) */
  private rest = new Uint8Array(0)

  constructor(key: Uint8Array, iv: Uint8Array) {
    if (iv.length !== 16) throw new Error('CTR IV must be 16 bytes')
    this.key = Uint8Array.from(key)
    this.counter = Uint8Array.from(iv)
  }

  /** Keystream for `n` more blocks; ECB over the successive counter values. */
  private blocks(n: number): Uint8Array {
    const ctrs = new Uint8Array(n * 16)
    for (let b = 0; b < n; b++) {
      ctrs.set(this.counter, b * 16)
      for (let i = 15; i >= 0; i--) {
        this.counter[i] = (this.counter[i] + 1) & 0xff
        if (this.counter[i] !== 0) break
      }
    }
    // noble ciphers are single-use per instance, so each batch gets a fresh ECB instance
    return ecb(this.key, { disablePadding: true }).encrypt(ctrs)
  }

  apply(data: Uint8Array): Uint8Array {
    let ks = this.rest
    if (ks.length < data.length) {
      const more = this.blocks(Math.ceil((data.length - ks.length) / 16))
      const all = new Uint8Array(ks.length + more.length)
      all.set(ks)
      all.set(more, ks.length)
      ks = all
    }
    this.rest = ks.slice(data.length)
    return data.map((x, i) => x ^ ks[i])
  }
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

export class Security1Client {
  private readonly secret: Uint8Array
  readonly publicKey: Uint8Array
  private stream?: CtrStream
  private verified = false

  constructor(
    private readonly pop: string,
    secretKey?: Uint8Array,
  ) {
    this.secret = secretKey ?? x25519.utils.randomSecretKey()
    this.publicKey = x25519.getPublicKey(this.secret)
  }

  /** SessionData for the first `prov-session` write. */
  cmd0(): Uint8Array {
    return encodeSessionCmd0(this.publicKey)
  }

  /** Handles Resp0 and returns SessionData for the second `prov-session` write. */
  resp0(buf: Uint8Array): Uint8Array {
    let d
    try {
      d = decodeSessionData(buf)
    } catch {
      throw new SessionError('protocol', 'Malformed session response')
    }
    if (d.msg !== Sec1Msg.Response0 || d.status !== Status.Success || d.devicePubkey?.length !== 32 || d.deviceRandom?.length !== 16)
      throw new SessionError('protocol', `Unexpected session response (status ${d.status ?? '?'})`)
    const key = sec1SessionKey(x25519.getSharedSecret(this.secret, d.devicePubkey), this.pop)
    this.stream = new CtrStream(key, d.deviceRandom)
    return encodeSessionCmd1(this.stream.apply(d.devicePubkey))
  }

  /** Handles Resp1; throws SessionError('pop') when the device proves a different key. */
  resp1(buf: Uint8Array) {
    if (!this.stream) throw new SessionError('protocol', 'Session not started')
    let d
    try {
      d = decodeSessionData(buf)
    } catch {
      throw new SessionError('pop', 'Malformed verify response')
    }
    if (d.msg !== Sec1Msg.Response1 || d.status !== Status.Success || !d.deviceVerify)
      throw new SessionError('pop', `Session rejected (status ${d.status ?? '?'})`)
    if (!equal(this.stream.apply(d.deviceVerify), this.publicKey)) throw new SessionError('pop', 'Device verification failed')
    this.verified = true
  }

  get ready(): boolean {
    return this.verified
  }

  encrypt(data: Uint8Array): Uint8Array {
    if (!this.verified || !this.stream) throw new SessionError('protocol', 'No secure session')
    return this.stream.apply(data)
  }

  decrypt(data: Uint8Array): Uint8Array {
    return this.encrypt(data)
  }
}
