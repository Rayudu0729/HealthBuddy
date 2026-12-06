/** Minimal WAV/PCM helpers (16-bit PCM only). No external tools. */

export interface Pcm {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  /** raw little-endian sample bytes from the data chunk */
  data: Buffer;
}

/** Parse a RIFF/WAVE buffer. Throws on anything that is not PCM (format 1 or WAVE_FORMAT_EXTENSIBLE). */
export function parseWav(buf: Buffer): Pcm {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a RIFF/WAVE file');
  }
  let fmt: Omit<Pcm, 'data'> | null = null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buf.length) throw new Error('Truncated fmt chunk');
      const format = buf.readUInt16LE(body);
      if (format !== 1 && format !== 0xfffe) throw new Error(`Unsupported WAV format ${format} (need PCM)`);
      fmt = { channels: buf.readUInt16LE(body + 2), sampleRate: buf.readUInt32LE(body + 4), bitsPerSample: buf.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      if (!fmt) throw new Error('data chunk before fmt chunk');
      // Streamed WAVs may carry 0 / 0xFFFFFFFF as size: take what is there.
      const end = size === 0 || size === 0xffffffff ? buf.length : Math.min(buf.length, body + size);
      return { ...fmt, data: buf.subarray(body, end) };
    }
    off = body + size + (size & 1);
  }
  throw new Error('No data chunk');
}

/** 16-bit PCM (any channel count) -> mono Int16 samples (channels averaged). */
export function toMonoInt16(p: Pick<Pcm, 'channels' | 'bitsPerSample' | 'data'>): Int16Array {
  if (p.bitsPerSample !== 16) throw new Error(`Unsupported bit depth ${p.bitsPerSample} (need 16)`);
  const ch = Math.max(1, p.channels);
  const frames = Math.floor(p.data.length / (2 * ch));
  const out = new Int16Array(frames);
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < ch; c++) s += p.data.readInt16LE((i * ch + c) * 2);
    out[i] = Math.round(s / ch);
  }
  return out;
}

/** Resample mono Int16. Downsampling averages over the source window (crude anti-alias); upsampling interpolates linearly. */
export function resample(input: Int16Array, from: number, to: number): Int16Array {
  if (from === to || input.length === 0) return input;
  const ratio = from / to;
  const n = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * ratio;
    if (ratio > 1) {
      const a = Math.max(0, Math.floor(p - ratio / 2 + 0.5));
      const b = Math.min(input.length, Math.floor(p + ratio / 2 + 0.5));
      let s = 0;
      for (let k = a; k < b; k++) s += input[k];
      out[i] = b > a ? Math.round(s / (b - a)) : input[Math.min(input.length - 1, Math.round(p))];
    } else {
      const k = Math.floor(p);
      const f = p - k;
      const x0 = input[Math.min(k, input.length - 1)];
      const x1 = input[Math.min(k + 1, input.length - 1)];
      out[i] = Math.round(x0 + (x1 - x0) * f);
    }
  }
  return out;
}

/** Mono 16-bit PCM WAV with a canonical 44-byte header. */
export function writeWav(samples: Int16Array, sampleRate: number): Buffer {
  const dataLen = samples.length * 2;
  const b = Buffer.alloc(44 + dataLen);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + dataLen, 4);
  b.write('WAVE', 8, 'ascii');
  b.write('fmt ', 12, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2, 28); // byte rate
  b.writeUInt16LE(2, 32); // block align
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(samples[i], 44 + i * 2);
  return b;
}
