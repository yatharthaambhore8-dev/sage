// Passes microphone samples to the page in blocks of 512 (32 ms at 16 kHz).
class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Float32Array(512)
    this.filled = 0
  }
  process([input]) {
    const samples = input[0]
    if (!samples) return true
    for (let i = 0; i < samples.length; i++) {
      this.block[this.filled++] = samples[i]
      if (this.filled === this.block.length) {
        this.port.postMessage(this.block)
        this.filled = 0
      }
    }
    return true
  }
}
registerProcessor('sage-capture', Capture)
