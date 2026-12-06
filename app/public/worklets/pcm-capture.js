// AudioWorklet: microphone (context rate) -> 16 kHz mono s16le, 20 ms (320 samples / 640 bytes) frames.
// Each frame is posted to the main thread as a transferable ArrayBuffer.
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 16000 // input samples per output sample
    this.pos = 0
    this.acc = 0
    this.cnt = 0
    this.frame = new Int16Array(320)
    this.n = 0
  }

  emit(v) {
    const s = Math.max(-1, Math.min(1, v))
    this.frame[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff
    if (this.n === 320) {
      this.port.postMessage(this.frame.buffer, [this.frame.buffer])
      this.frame = new Int16Array(320)
      this.n = 0
    }
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    for (let i = 0; i < ch.length; i++) {
      // Box-filter decimation: average the input samples that fall into each output slot.
      this.acc += ch[i]
      this.cnt++
      this.pos += 1
      while (this.pos >= this.ratio) {
        this.pos -= this.ratio
        this.emit(this.cnt ? this.acc / this.cnt : ch[i])
        this.acc = 0
        this.cnt = 0
      }
    }
    return true
  }
}
registerProcessor('pcm-capture', PcmCapture)
