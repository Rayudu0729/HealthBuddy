/**
 * Minimal protobuf (proto3) wire-format writer/reader for the handful of small ESP-IDF
 * provisioning messages. Only varint (0) and length-delimited (2) fields are written;
 * fixed32/fixed64 fields are skipped on read.
 */

export class PbWriter {
  private out: number[] = []

  private varint(v: bigint) {
    let n = BigInt.asUintN(64, v)
    while (n > 0x7fn) {
      this.out.push(Number(n & 0x7fn) | 0x80)
      n >>= 7n
    }
    this.out.push(Number(n))
  }

  private tag(no: number, wt: 0 | 2) {
    this.varint(BigInt((no << 3) | wt))
  }

  /** uint32 / enum / int32 / bool. Proto3 omits defaults unless `always` (oneof members). */
  int(no: number, v: number | boolean, always = false): this {
    const n = typeof v === 'boolean' ? (v ? 1 : 0) : v
    if (!n && !always) return this
    this.tag(no, 0)
    this.varint(BigInt(n))
    return this
  }

  bytes(no: number, b: Uint8Array, always = false): this {
    if (!b.length && !always) return this
    this.tag(no, 2)
    this.varint(BigInt(b.length))
    for (const x of b) this.out.push(x)
    return this
  }

  /** Sub-message: always written (it is how proto3 marks which oneof member is set). */
  msg(no: number, m: PbWriter | Uint8Array): this {
    return this.bytes(no, m instanceof PbWriter ? m.finish() : m, true)
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.out)
  }
}

export type PbValue = bigint | Uint8Array

export class PbError extends Error {}

/** Parsed message: field number -> values in wire order. */
export class PbMessage {
  readonly fields = new Map<number, PbValue[]>()

  constructor(buf: Uint8Array) {
    let i = 0
    const varint = (): bigint => {
      let r = 0n
      let shift = 0n
      for (;;) {
        if (i >= buf.length) throw new PbError('truncated varint')
        const b = buf[i++]
        r |= BigInt(b & 0x7f) << shift
        if (!(b & 0x80)) return r
        shift += 7n
        if (shift > 63n) throw new PbError('varint too long')
      }
    }
    while (i < buf.length) {
      const key = Number(varint())
      const no = key >>> 3
      const wt = key & 7
      let v: PbValue
      if (wt === 0) v = varint()
      else if (wt === 2) {
        const len = Number(varint())
        if (i + len > buf.length) throw new PbError('truncated field')
        v = buf.slice(i, i + len)
        i += len
      } else if (wt === 1 || wt === 5) {
        i += wt === 1 ? 8 : 4
        if (i > buf.length) throw new PbError('truncated field')
        continue
      } else throw new PbError(`unsupported wire type ${wt}`)
      const list = this.fields.get(no)
      if (list) list.push(v)
      else this.fields.set(no, [v])
    }
  }

  has(no: number): boolean {
    return this.fields.has(no)
  }

  private last(no: number): PbValue | undefined {
    const l = this.fields.get(no)
    return l?.[l.length - 1]
  }

  uint(no: number): number {
    const v = this.last(no)
    return typeof v === 'bigint' ? Number(BigInt.asUintN(32, v)) : 0
  }

  int32(no: number): number {
    const v = this.last(no)
    return typeof v === 'bigint' ? Number(BigInt.asIntN(32, v)) : 0
  }

  bool(no: number): boolean {
    return this.uint(no) !== 0
  }

  bytes(no: number): Uint8Array {
    const v = this.last(no)
    return v instanceof Uint8Array ? v : new Uint8Array(0)
  }

  /** Sub-message, or undefined when absent. */
  msg(no: number): PbMessage | undefined {
    const v = this.last(no)
    return v instanceof Uint8Array ? new PbMessage(v) : undefined
  }

  msgs(no: number): PbMessage[] {
    return (this.fields.get(no) ?? []).filter((v): v is Uint8Array => v instanceof Uint8Array).map((v) => new PbMessage(v))
  }
}
