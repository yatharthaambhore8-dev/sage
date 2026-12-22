import { toMood, type Mood } from '../voice/moods'
import { toSpeakable, type SpeechLang } from '../voice/speakable'

export interface ReplyHandlers {
  onHeard(text: string): void
  onSay(sentence: string, lang: SpeechLang, mood: Mood | null): void
  onShow(textSoFar: string): void
}

const TAG = /<(\/?)(heard|say|show)(\s[^<>]{0,60})?>/
/** The end of the text, when it could still be the start of a tag. */
const HALF_TAG = /<(?:[/a-z][^<>]{0,70})?$/

/**
 * Reads Sage's answer while it streams in. The answer has three parts:
 *   <heard>what the user said</heard> <say lang="hi" mood="happy">spoken words</say>
 *   <show>text to read</show>
 * Spoken sentences are passed on one at a time, so the voice can start before the answer is done.
 */
export class ReplyParser {
  private buffer = ''
  private part: 'heard' | 'say' | 'show' | null = null
  private lang: SpeechLang = 'hi'
  private mood: Mood | null = null
  private heard = ''
  private pendingSay = ''
  private shown = ''
  private stray = ''
  private spoke = false

  constructor(private readonly on: ReplyHandlers) {}

  push(chunk: string): void {
    this.buffer += chunk
    for (;;) {
      const tag = TAG.exec(this.buffer)
      if (!tag) break
      this.take(this.buffer.slice(0, tag.index))
      this.buffer = this.buffer.slice(tag.index + tag[0].length)
      if (tag[1]) this.close()
      else {
        this.close()
        this.part = tag[2] as 'heard' | 'say' | 'show'
        if (this.part === 'say') {
          const lang = /\blang="?(hi|en)\b/.exec(tag[3] ?? '')?.[1]
          if (lang) this.lang = lang as SpeechLang
          this.mood = toMood(/\bmood="?([a-z]+)/.exec(tag[3] ?? '')?.[1])
        }
        if (this.part === 'show' && this.shown) this.shown += '\n\n'
      }
    }
    // Keep back a possible half-received tag.
    const safe = HALF_TAG.exec(this.buffer)?.index ?? this.buffer.length
    this.take(this.buffer.slice(0, safe))
    this.buffer = this.buffer.slice(safe)
  }

  /** Call when one model response is complete. More may follow after tools have run. */
  endRound(): void {
    this.take(this.buffer)
    this.buffer = ''
    this.close()
    // The model forgot the tags: show and say the plain text.
    const plain = this.stray.trim()
    this.stray = ''
    if (plain) {
      this.shown += (this.shown ? '\n\n' : '') + plain
      this.on.onShow(this.shown.trim())
      if (!this.spoke) {
        this.lang = /[ऀ-ॿ]/.test(plain) ? 'hi' : 'en'
        this.mood = null
        this.say(plain, true)
      }
    }
  }

  get text(): string {
    return this.shown.trim()
  }

  private take(text: string): void {
    if (!text) return
    if (this.part === 'heard') this.heard += text
    else if (this.part === 'say') this.say(text, false)
    else if (this.part === 'show') {
      this.shown += text
      this.on.onShow(this.shown.trim())
    } else this.stray += text
  }

  private close(): void {
    if (this.part === 'heard') {
      const text = this.heard.trim()
      this.heard = ''
      if (text) this.on.onHeard(text)
    }
    if (this.part === 'say') this.say('', true)
    this.part = null
  }

  private say(text: string, flush: boolean): void {
    this.pendingSay += text
    for (;;) {
      const end = /[.!?।۔॥]+["')\]]?\s+|\n+/.exec(this.pendingSay)
      if (!end) break
      this.emit(this.pendingSay.slice(0, end.index + end[0].length))
      this.pendingSay = this.pendingSay.slice(end.index + end[0].length)
    }
    if (flush) {
      this.emit(this.pendingSay)
      this.pendingSay = ''
    }
  }

  private emit(sentence: string): void {
    const speech = toSpeakable(sentence, this.lang)
    if (!speech) return
    this.spoke = true
    this.on.onSay(speech, this.lang, this.mood)
  }
}
