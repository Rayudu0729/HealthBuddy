import { describe, expect, it } from 'vitest';
import { bytesToInt16, int16ToBytes, LinearResampler, resampleLinear } from '../src/resample';

const ramp = (n: number) => Int16Array.from({ length: n }, (_, i) => i * 10);

describe('linear resampler', () => {
  it('scales the sample count by the rate ratio both ways', () => {
    expect(resampleLinear(new Int16Array(320), 16000, 24000)).toHaveLength(479); // (n - 1) * 1.5 + 1: the tail sample comes with the next chunk when streaming
    expect(resampleLinear(new Int16Array(480), 24000, 16000)).toHaveLength(320);
    expect(resampleLinear(new Int16Array(0), 16000, 24000)).toHaveLength(0);
  });

  it('keeps a constant signal and interpolates a ramp linearly', () => {
    expect([...resampleLinear(new Int16Array(10).fill(1234), 16000, 24000)].every((v) => v === 1234)).toBe(true);
    // 16k -> 24k: output k sits at input position k * 2/3
    const up = resampleLinear(ramp(4), 16000, 24000);
    expect([...up]).toEqual([0, 7, 13, 20, 27]);
    // 24k -> 16k: output k sits at input position k * 1.5
    expect([...resampleLinear(ramp(6), 24000, 16000)]).toEqual([0, 15, 30, 45]);
  });

  it('gives the same result fed in chunks as fed whole (stream state is kept)', () => {
    const sig = Int16Array.from({ length: 4801 }, (_, i) => Math.round(8000 * Math.sin(i / 7)));
    for (const [from, to] of [[16000, 24000], [24000, 16000]]) {
      const whole = resampleLinear(sig, from, to);
      const rs = new LinearResampler(from, to);
      const parts: number[] = [];
      for (let off = 0; off < sig.length; off += 333) parts.push(...rs.process(sig.subarray(off, off + 333)));
      expect(parts).toEqual([...whole]);
    }
  });

  it('converts s16le bytes and back', () => {
    const s = Int16Array.from([0, 1, -1, 32767, -32768]);
    expect([...bytesToInt16(int16ToBytes(s))]).toEqual([...s]);
    expect(bytesToInt16(Buffer.alloc(5))).toHaveLength(2); // odd trailing byte ignored
  });
});
