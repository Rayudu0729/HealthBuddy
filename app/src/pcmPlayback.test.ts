import source from '../public/worklets/pcm-playback.js?raw'

const FRAME = 320 // 20 ms at 16 kHz

interface Player {
  port: { onmessage: (e: { data: ArrayBuffer | string }) => void }
  size: number
  process: (i: unknown[], o: Float32Array[][]) => boolean
}

function load(rate: number): Player {
  let Cls: (new () => Player) | undefined
  class Base {
    port = {}
  }
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', source)(
    Base,
    (_: string, c: new () => Player) => (Cls = c),
    rate,
  )
  return new Cls!()
}

/** 200 Hz tone, continuous across frames. */
function tone(n: number) {
  const f = new Int16Array(FRAME)
  for (let i = 0; i < FRAME; i++) f[i] = 10000 * Math.sin((2 * Math.PI * 200 * (n * FRAME + i)) / 16000)
  return f.buffer
}

describe.each([16000, 48000])('pcm-playback at %i Hz', (rate) => {
  const run = (ticks: number, arrivals: (tick: number) => number) => {
    const p = load(rate)
    const out: number[] = []
    const sizes: number[] = []
    let sent = 0
    for (let t = 0; t < ticks; t++) {
      for (let k = arrivals(t); k > 0; k--) p.port.onmessage({ data: tone(sent++) })
      const ch = new Float32Array(rate / 50)
      p.process([], [[ch]])
      out.push(...ch)
      sizes.push(p.size)
    }
    return { out, sizes }
  }
  const ms = (samples: number) => samples / 16

  it('returns to the normal delay after a late burst, without clicks', () => {
    // 1 s normal, then 240 ms of extra audio at once, then normal again
    const { out, sizes } = run(500, (t) => (t === 50 ? 13 : 1))
    expect(ms(sizes[60])).toBeGreaterThan(300)
    expect(ms(sizes[499])).toBeLessThanOrEqual(160)
    expect(ms(sizes[499])).toBeGreaterThanOrEqual(100)
    const start = out.findIndex((v) => v !== 0)
    let step = 0
    for (let i = start + 1; i < out.length; i++) step = Math.max(step, Math.abs(out[i] - out[i - 1]))
    const normal = (10000 / 32768) * 2 * Math.PI * (200 / rate)
    expect(step).toBeLessThan(normal * 1.5)
  })

  it('leaves a steady or merely jittery stream alone', () => {
    const steady = run(500, () => 1)
    expect(ms(steady.sizes[499])).toBe(ms(steady.sizes[20]))
    const jittery = run(500, (t) => (t % 5 === 4 ? 5 : 0)) // 100 ms bursts
    expect(jittery.sizes[499]).toBe(jittery.sizes[249])
  })
})
