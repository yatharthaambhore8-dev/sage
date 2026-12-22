import type { Mood } from './moods'
import type { SpeechLang } from './speakable'
import { emit } from '../bus'
import { FriendlyError, isAbort } from '../errors'
import { getSettings } from '../settings'
import { voiceService } from './chatterbox'

export interface Sentence {
  text: string
  lang: SpeechLang
  mood: Mood | null
  /** Start sooner, at slightly lower quality. */
  quick: boolean
}

/** Anything that can turn text into a WAV file. */
export interface VoiceProvider {
  speak(sentence: Sentence, signal: AbortSignal): Promise<Uint8Array>
}

interface Item extends Omit<Sentence, 'quick'> {
  turn: number
  first: boolean
}

/**
 * Speaks sentences in order. While one is playing the next one is already being made.
 * Calling silence() stops everything at once.
 */
export class Speaker {
  private queue: Item[] = []
  private controller = new AbortController()
  private working = false
  private lastTurn = 0
  private fallbackUntil = 0
  private hurry = false

  constructor(
    private readonly backup: () => VoiceProvider | null,
    /** Reports when the first sound of a turn is ready. */
    private readonly onFirst: (turn: number, madeInMs: number) => void = () => undefined
  ) {}

  say(turn: number, text: string, lang: SpeechLang, mood: Mood | null = null): void {
    if (!getSettings().speak) return
    this.queue.push({ turn, text, lang, mood, first: turn !== this.lastTurn })
    this.lastTurn = turn
    void this.work()
  }

  /** Tells the interface when the last sentence of a turn has been sent. */
  end(turn: number): void {
    this.queue.push({ turn, text: '', lang: 'hi', mood: null, first: false })
    void this.work()
  }

  /** True while there is still something to say for the current turn. */
  get busy(): boolean {
    return this.working || this.queue.length > 0
  }

  silence(): void {
    this.queue = []
    this.controller.abort()
    this.controller = new AbortController()
    void voiceService.cancel()
    emit({ type: 'silence' })
  }

  private async work(): Promise<void> {
    if (this.working) return
    this.working = true
    try {
      for (let item = this.queue.shift(); item; item = this.queue.shift()) {
        if (!item.text) {
          emit({ type: 'speech-end', turn: item.turn })
          continue
        }
        const { signal } = this.controller
        try {
          const started = performance.now()
          const audio = await this.make({ ...item, first: item.first || this.hurry }, signal)
          // A prepared opener is over quickly, so the sentence after it has to be ready soon.
          this.hurry = performance.now() - started < 60
          if (!signal.aborted && audio) {
            if (item.first) this.onFirst(item.turn, performance.now() - started)
            emit({ type: 'speech', turn: item.turn, text: item.text, ...audio })
          }
        } catch (error) {
          if (isAbort(error, signal)) continue
          const e =
            error instanceof FriendlyError
              ? error
              : new FriendlyError("Sage can't speak right now", 'The answer is in the chat.')
          emit({ type: 'notice', tone: 'error', title: e.title, body: e.body })
          // Do not repeat the same error for every sentence of this answer.
          this.queue = this.queue.filter((q) => !q.text)
        }
      }
    } finally {
      this.working = false
    }
  }

  private async make(
    { text, lang, mood, first }: Item,
    signal: AbortSignal
  ): Promise<{ audio: Uint8Array; speed: number } | null> {
    const { voiceEngine, voiceFallback, speed } = getSettings()
    const backup = this.backup()
    const sentence: Sentence = { text, lang, mood, quick: first }

    if (voiceEngine === 'cloned' && Date.now() > this.fallbackUntil) {
      try {
        // The service already applies the speed.
        return { audio: await voiceService.speak(sentence, signal), speed: 1 }
      } catch (error) {
        if (isAbort(error, signal)) throw error
        if (!voiceFallback || !backup) throw error
        // Use the other voice for a minute, then try the cloned one again.
        this.fallbackUntil = Date.now() + 60_000
        const e = error as FriendlyError
        emit({
          type: 'notice',
          tone: 'info',
          title: e.title ?? 'The cloned voice had a problem',
          body: 'Sage is using the backup Gemini voice for now.'
        })
      }
    }
    if (!backup) return null
    return { audio: await backup.speak(sentence, signal), speed }
  }
}
