// خيط الصوت: يسلّم المايكروفون قطعًا من ٥٠ ملّي ثانية أول بأول.
const FRAME = sampleRate / 20

class Capture extends AudioWorkletProcessor {
  frame = new Float32Array(FRAME)
  filled = 0
  open = true

  constructor() {
    super()
    this.port.onmessage = () => {
      this.open = false
      this.port.postMessage({ last: true, audio: this.frame.slice(0, this.filled) })
    }
  }

  process([input]) {
    if (!this.open) return false
    for (const x of input[0] ?? []) {
      this.frame[this.filled++] = x
      if (this.filled === FRAME) {
        this.port.postMessage({ last: false, audio: this.frame.slice() })
        this.filled = 0
      }
    }
    return true
  }
}
registerProcessor('jisr-capture', Capture)
