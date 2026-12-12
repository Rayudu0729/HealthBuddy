/**
 * Streaming linear-interpolation resampler for mono Int16 PCM (live voice: device 16 kHz <-> upstream 24 kHz).
 * Keeps the last sample and the fractional read position between chunks, so feeding a signal in pieces
 * gives the same output as feeding it whole. No anti-alias filter (fine for speech 24k -> 16k).
 */
export class LinearResampler {
  /** Read position in the current chunk, in units of 1/to input samples (exact integer math, no drift).
   *  -to <= t < 0 means "between the previous chunk's last sample and input[0]". */
  private t = 0;
  private prev = 0;

  constructor(readonly from: number, readonly to: number) {
    if (!(Number.isInteger(from) && Number.isInteger(to) && from > 0 && to > 0)) throw new Error('sample rates must be positive integers');
  }

  process(input: Int16Array): Int16Array {
    const n = input.length;
    if (n === 0) return new Int16Array(0);
    if (this.from === this.to) return input.slice();
    const { from, to } = this;
    const at = (i: number) => (i < 0 ? this.prev : input[i]);
    const out = new Int16Array(Math.floor(((n - 1) * to - this.t) / from) + 1);
    let len = 0;
    let t = this.t;
    for (; t <= (n - 1) * to; t += from) {
      const k = Math.floor(t / to);
      const r = t - k * to;
      out[len++] = r === 0 ? at(k) : Math.round(at(k) + ((at(k + 1) - at(k)) * r) / to);
    }
    this.t = t - n * to;
    this.prev = input[n - 1];
    return out.subarray(0, len);
  }
}

/** One-shot linear resample (whole signal). */
export function resampleLinear(input: Int16Array, from: number, to: number): Int16Array {
  return new LinearResampler(from, to).process(input);
}

/** s16le bytes -> Int16Array (copy; an odd trailing byte is ignored). */
export function bytesToInt16(b: Buffer): Int16Array {
  const out = new Int16Array(b.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2);
  return out;
}

/** Int16Array -> s16le bytes. */
export function int16ToBytes(s: Int16Array): Buffer {
  const b = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) b.writeInt16LE(s[i], i * 2);
  return b;
}
