// AudioWorklet: jitter buffer + resampler for 16 kHz mono s16le frames received from the watch.
// Main thread posts ArrayBuffers (any length). Playback starts once ~120 ms is buffered; on underrun it
// re-buffers; if more than ~400 ms piles up, the oldest audio is dropped to keep latency bounded.
const IN_RATE = 16000
const CAP = IN_RATE * 2 // 2 s ring buffer
const TARGET = IN_RATE * 0.12
const MAX = IN_RATE * 0.4

class PcmPlayback extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Float32Array(CAP)
    this.r = 0
    this.w = 0
    this.size = 0
    this.frac = 0
    this.step = IN_RATE / sampleRate
    this.playing = false
    this.port.onmessage = (e) => {
      if (e.data === 'flush') {
        this.r = this.w = this.size = 0
        this.playing = false
        return
      }
      const s = new Int16Array(e.data)
      for (let i = 0; i < s.length; i++) {
        this.buf[this.w] = s[i] / 32768
        this.w = (this.w + 1) % CAP
        if (this.size === CAP) this.r = (this.r + 1) % CAP
        else this.size++
      }
      if (this.size > MAX) {
        const drop = this.size - TARGET
        this.r = (this.r + drop) % CAP
        this.size -= drop
      }
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0]
    const ch0 = out[0]
    if (!this.playing && this.size >= TARGET) this.playing = true
    for (let i = 0; i < ch0.length; i++) {
      if (!this.playing || this.size < 2) {
        if (this.playing) this.playing = false // underrun: wait for TARGET again
        ch0[i] = 0
        continue
      }
      const a = this.buf[this.r]
      const b = this.buf[(this.r + 1) % CAP]
      ch0[i] = a + (b - a) * this.frac
      this.frac += this.step
      while (this.frac >= 1) {
        this.frac -= 1
        this.r = (this.r + 1) % CAP
        this.size--
      }
    }
    for (let c = 1; c < out.length; c++) out[c].set(ch0)
    return true
  }
}
registerProcessor('pcm-playback', PcmPlayback)
