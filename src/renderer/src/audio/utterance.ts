export const SAMPLE_RATE = 16_000
const BLOCK = 512
const BLOCK_MS = (BLOCK / SAMPLE_RATE) * 1000
const blocks = (ms: number): number => Math.round(ms / BLOCK_MS)

/** Sound kept from before the start was noticed, so the first word is not cut. */
const BEFORE = blocks(400)
const BEFORE_STRICT = blocks(1100)
/** The silence that ends a sentence. People often stop for half a second to think. */
export const END_SILENCE_MS = { quick: 500, normal: 900, patient: 1500 }
const SHORTEST = blocks(250)
const LONGEST = blocks(60_000)

export interface Utterance {
  samples: Float32Array
  /** performance.now() when the user really stopped, not when the silence was noticed. */
  endedAt: number
}

/**
 * Finds where speech starts and ends. It compares each 32 ms block with the background noise,
 * which it keeps measuring.
 */
export class UtteranceDetector {
  private floor = -55
  private recent: Float32Array[] = []
  private speech: Float32Array[] | null = null
  /** Which of the latest blocks were loud. */
  private loud: boolean[] = []
  private voiced = 0
  private quiet = 0

  constructor(
    private readonly on: { start(): void; end(u: Utterance): void; drop(): void },
    /** True while Sage is talking. Then only clear, longer speech counts, not echo. */
    private readonly strict: () => boolean,
    private readonly endSilence: () => number = () => END_SILENCE_MS.normal
  ) {}

  push(block: Float32Array, now: number): void {
    let sum = 0
    for (const s of block) sum += s * s
    const db = 10 * Math.log10(sum / block.length + 1e-10)
    const strict = this.strict()
    const isLoud = db > Math.max(this.floor + (strict ? 18 : 11), strict ? -42 : -48)

    if (!this.speech) {
      // Follow the background: down quickly, up slowly.
      this.floor += (db - this.floor) * (db < this.floor ? 0.2 : 0.015)
      this.floor = Math.min(Math.max(this.floor, -75), -30)
      this.recent.push(block)
      while (this.recent.length > (strict ? BEFORE_STRICT : BEFORE)) this.recent.shift()
      // While Sage talks, echo cancelling chops the user's words into pieces. So count the loud
      // blocks in a short window instead of waiting for an unbroken stretch.
      this.loud.push(isLoud)
      while (this.loud.length > blocks(strict ? 900 : 200)) this.loud.shift()
      const count = this.loud.filter(Boolean).length
      if (count >= blocks(strict ? 220 : 100)) {
        this.speech = this.recent
        this.recent = []
        this.voiced = count
        this.loud = []
        this.quiet = 0
        this.on.start()
      }
      return
    }

    this.speech.push(block)
    if (isLoud) {
      this.voiced++
      this.quiet = 0
    } else this.quiet++
    if (this.quiet >= blocks(this.endSilence()) || this.speech.length >= LONGEST) this.finish(now)
  }

  /** Ends the current utterance now, for example when the mic is switched off mid-sentence. */
  finish(now: number): void {
    const speech = this.speech
    this.speech = null
    if (!speech) return
    if (this.voiced < SHORTEST) return this.on.drop()
    const samples = new Float32Array(speech.length * BLOCK)
    speech.forEach((b, i) => samples.set(b, i * BLOCK))
    this.on.end({ samples, endedAt: now - this.quiet * BLOCK_MS })
  }
}

export function toWav(samples: Float32Array): Uint8Array {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, s: string): void =>
    [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  out.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVEfmt ')
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true)
  out.setUint16(22, 1, true)
  out.setUint32(24, SAMPLE_RATE, true)
  out.setUint32(28, SAMPLE_RATE * 2, true)
  out.setUint16(32, 2, true)
  out.setUint16(34, 16, true)
  text(36, 'data')
  out.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true))
  return new Uint8Array(out.buffer)
}
