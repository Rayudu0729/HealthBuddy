// AudioWorklet: jitter buffer + resampler for 16 kHz mono s16le frames received from the watch.
// Main thread posts ArrayBuffers (any length). Playback starts once ~120 ms is buffered; on underrun it
// re-buffers; if more than ~400 ms piles up, the oldest audio is dropped to keep latency bounded.
// Audio that stayed queued for a whole second (left over from a late burst) is only delay: it is removed
// in 20 ms pieces, each faded into what follows.
const IN_RATE = 16000
const CAP = IN_RATE * 2 // 2 s ring buffer
const TARGET = IN_RATE * 0.12
const MAX = IN_RATE * 0.4
const CHUNK = IN_RATE * 0.02
const TRIM_GAP = CHUNK * 3 // played between two removed pieces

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
    this.resetWindow()
    this.port.onmessage = (e) => {
      if (e.data === 'flush') {
        this.r = this.w = this.size = 0
        this.playing = false
        this.resetWindow()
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
        this.resetWindow()
      }
    }
  }

  resetWindow() {
    this.min = CAP // lowest fill level in this window
    this.played = 0 // input samples played in this window
    this.trim = 0 // pieces still to remove
    this.gap = 0
    this.fade = 0 // samples left in the current fade
  }

  /** One input sample was played: move on, and keep the standing delay near TARGET. */
  advance() {
    this.r = (this.r + 1) % CAP
    this.size--
    if (this.fade > 0) {
      if (--this.fade === 0) {
        this.r = (this.r + CHUNK) % CAP
        this.size -= CHUNK
      }
    } else if (this.trim > 0 && ++this.gap >= TRIM_GAP && this.size > CHUNK * 2 + 2) {
      this.trim--
      this.gap = 0
      this.fade = CHUNK
    }
    this.min = Math.min(this.min, this.size)
    if (++this.played >= IN_RATE && this.fade === 0) {
      const extra = Math.floor((this.min - TARGET) / CHUNK)
      this.resetWindow()
      this.trim = Math.max(0, extra)
    }
  }

  /** Input sample `i` places ahead, mixed with the audio one piece later while fading. */
  at(i) {
    const a = this.buf[(this.r + i) % CAP]
    if (this.fade === 0) return a
    const t = Math.min(1, (CHUNK - this.fade + i) / CHUNK)
    return a + (this.buf[(this.r + i + CHUNK) % CAP] - a) * t
  }

  process(_inputs, outputs) {
    const out = outputs[0]
    const ch0 = out[0]
    if (!this.playing && this.size >= TARGET) {
      this.playing = true
      this.resetWindow()
    }
    for (let i = 0; i < ch0.length; i++) {
      if (!this.playing || this.size < 2) {
        if (this.playing) this.playing = false // underrun: wait for TARGET again
        ch0[i] = 0
        continue
      }
      const a = this.at(0)
      const b = this.at(1)
      ch0[i] = a + (b - a) * this.frac
      this.frac += this.step
      while (this.frac >= 1) {
        this.frac -= 1
        this.advance()
      }
    }
    for (let c = 1; c < out.length; c++) out[c].set(ch0)
    return true
  }
}
registerProcessor('pcm-playback', PcmPlayback)
