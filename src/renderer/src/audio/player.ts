import { useSage } from '../state/store'
import { analyserSource } from './analyser'
import { setSignalSource, type SignalSource } from './frame'

interface Clip {
  audio: Uint8Array
  speed: number
}

/** Plays Sage's sentences one after another. The waveform and glow read the same sound. */
class Player {
  private queue: Clip[] = []
  private context: AudioContext | null = null
  private source: SignalSource | null = null
  private output: AnalyserNode | null = null
  private current: HTMLAudioElement | null = null
  /** When the user stopped talking. Cleared once the delay has been measured. */
  private waitingSince: number | null = null
  /** More sentences of this answer may still come. */
  private open = false
  private gapTimer: number | undefined

  measureFrom(time: number | null): void {
    this.waitingSince = time
  }

  add(clip: Clip): void {
    this.open = true
    this.queue.push(clip)
    if (!this.current) void this.next()
  }

  /** The last sentence has arrived. */
  end(): void {
    this.open = false
    if (!this.current) this.finished()
  }

  /** Stops the sound immediately and forgets everything that was waiting. */
  silence(): void {
    this.queue = []
    this.open = false
    const playing = this.current
    this.current = null
    if (playing) {
      playing.pause()
      URL.revokeObjectURL(playing.src)
    }
    this.finished()
  }

  async useSpeaker(deviceId: string): Promise<void> {
    const context = this.context as
      (AudioContext & { setSinkId?(id: string): Promise<void> }) | null
    await context?.setSinkId?.(deviceId).catch(() => undefined)
  }

  private async prepare(): Promise<AnalyserNode> {
    if (!this.context || !this.output) {
      this.context = new AudioContext()
      this.output = this.context.createAnalyser()
      this.output.fftSize = 2048
      this.output.smoothingTimeConstant = 0.6
      this.output.connect(this.context.destination)
      this.source = analyserSource(this.output)
      const { speakerId } = useSage.getState().settings
      if (speakerId) await this.useSpeaker(speakerId)
    }
    if (this.context.state === 'suspended') await this.context.resume()
    return this.output
  }

  private async next(): Promise<void> {
    window.clearTimeout(this.gapTimer)
    const clip = this.queue.shift()
    if (!clip) return this.finished()
    const url = URL.createObjectURL(new Blob([clip.audio as BlobPart], { type: 'audio/wav' }))
    const element = new Audio(url)
    this.current = element
    element.preservesPitch = true
    element.playbackRate = clip.speed
    const done = (): void => {
      if (this.current !== element) return
      URL.revokeObjectURL(url)
      this.current = null
      void this.next()
    }
    element.onended = done
    element.onerror = done
    try {
      const output = await this.prepare()
      if (this.current !== element) return
      this.context!.createMediaElementSource(element).connect(output)
      await element.play()
    } catch {
      return done()
    }
    if (this.current !== element) return
    if (this.waitingSince !== null) {
      const delay = performance.now() - this.waitingSince + this.context!.outputLatency * 1000
      this.waitingSince = null
      useSage.setState({ lastDelay: Math.round(delay) })
    }
    setSignalSource('voice', this.source)
    useSage.setState({ speaking: true })
  }

  private finished(): void {
    setSignalSource('voice', null)
    const quiet = (): void => {
      if (useSage.getState().speaking) useSage.setState({ speaking: false })
    }
    window.clearTimeout(this.gapTimer)
    // A short pause between two sentences still counts as speaking.
    if (this.open) this.gapTimer = window.setTimeout(quiet, 1200)
    else quiet()
  }
}

export const player = new Player()
