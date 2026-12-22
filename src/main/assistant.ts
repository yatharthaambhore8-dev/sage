import type { AiChat, AiProvider, Part, Round, ToolAnswer } from './ai/provider'
import { explainGemini, GeminiError, GeminiProvider } from './ai/gemini'
import { systemPrompt } from './ai/prompt'
import { ReplyParser } from './ai/reply-parser'
import { emit } from './bus'
import { conversations, memories, messages } from './db'
import { isAbort } from './errors'
import { hasApiKey, readApiKey } from './secrets'
import { getSettings } from './settings'
import { runTool, toolSpecs } from './tools/registry'
import { cameraFrame, forgetCapture, isCameraOn, sharedFrame } from './tools/screen'
import { MOODS } from './voice/moods'
import { ON_IT } from './voice/openers'
import type { SpeechLang } from './voice/speakable'
import { Speaker, type VoiceProvider } from './voice/speaker'
import { saveTiming } from './timings'
import type { ChatMessage, ConnectionState } from '../shared/types'

const MAX_ROUNDS = 12
const PAST_MESSAGES = 20

/** Runs one turn at a time: understand, use tools, answer in text and speech. */
class Assistant {
  readonly speaker = new Speaker(
    () => this.backupVoice(),
    (turn, voiceMs) => {
      if (turn && turn === this.turn) this.timing = { ...this.timing, voiceMs, soundAt: Date.now() }
    }
  )
  private timing: { sentAt: number; wordsAt?: number; voiceMs?: number; soundAt?: number } = {
    sentAt: 0
  }
  private lastLang: SpeechLang = 'hi'
  private provider: AiProvider | null = null
  private chat: AiChat | null = null
  private controller: AbortController | null = null
  private turn = 0
  private conversation: number | null = null
  private state: ConnectionState = 'no-key'
  /** Keeps what Sage already said when an answer is cut off. */
  private keepPartial: (() => void) | null = null

  get connection(): ConnectionState {
    return this.state
  }
  get conversationId(): number | null {
    return this.conversation
  }

  init(): void {
    this.conversation = conversations.latest()
    this.useSavedKey()
  }

  /** Call after the key changes. */
  useSavedKey(): void {
    const key = readApiKey()
    this.provider = key ? new GeminiProvider(key) : null
    this.chat = null
    this.setConnection(key ? 'ready' : 'no-key')
  }

  getProvider(): AiProvider | null {
    return this.provider
  }

  setConnection(state: ConnectionState): void {
    this.state = state
    emit({ type: 'connection', connection: state, hasKey: hasApiKey() })
  }

  history(): ChatMessage[] {
    return this.conversation === null ? [] : messages.list(this.conversation)
  }

  /** null starts a fresh conversation. It is only saved once something is said. */
  open(id: number | null): void {
    this.cancel()
    this.conversation = id !== null && conversations.exists(id) ? id : null
    this.chat = null
    emit({ type: 'conversation', id: this.conversation, messages: this.history() })
  }

  /** Stops thinking, tools and speech right now. */
  cancel(): void {
    this.keepPartial?.()
    this.keepPartial = null
    this.turn++
    // The cut-off turn may still be cleaning up its own history, so the next one starts from the
    // saved messages instead of sharing it.
    if (this.controller) this.chat = null
    this.controller?.abort()
    this.controller = null
    this.speaker.silence()
    emit({ type: 'phase', phase: 'idle' })
  }

  async send(input: { text: string } | { wav: Uint8Array }): Promise<void> {
    this.cancel()
    const provider = this.provider
    if (!provider) {
      emit({
        type: 'notice',
        tone: 'error',
        title: 'Sage needs a Gemini key',
        body: 'Open Settings and paste your free key from aistudio.google.com/apikey.'
      })
      return
    }

    const turn = this.turn
    const controller = new AbortController()
    this.controller = controller
    const { signal } = controller
    this.timing = { sentAt: Date.now() }
    let tools = 0
    let spoke = false
    emit({ type: 'phase', phase: 'thinking' })

    this.chat ??= provider.startChat({
      past: this.history()
        .slice(-PAST_MESSAGES)
        .map(({ role, text }) => ({ role, text }))
    })
    const chat = this.chat
    const isVoice = 'wav' in input
    let heard: string | null = isVoice ? null : input.text
    let skipped = isVoice
    if (!isVoice) this.save('user', input.text)

    const parser = new ReplyParser({
      onHeard: (text) => {
        if (heard !== null || signal.aborted) return
        heard = text
        skipped = false
        this.save('user', text)
      },
      onSay: (sentence, lang, mood) => {
        if (signal.aborted || skipped) return
        this.timing.wordsAt ??= Date.now()
        this.lastLang = lang
        spoke = true
        this.speaker.say(turn, sentence, lang, mood)
      },
      onShow: (text) => {
        if (!signal.aborted && !skipped) emit({ type: 'partial', text })
      }
    })

    this.keepPartial = () => {
      if (skipped || !parser.text) return
      this.save('sage', `${parser.text}…`)
    }

    try {
      const settings = getSettings()
      const round: Round = {
        model: settings.model,
        thinking: settings.thinking,
        system: systemPrompt(settings, memories.list()),
        tools: toolSpecs(),
        signal,
        onText: (chunk) => parser.push(chunk)
      }
      let calls = await chat.ask(await this.parts(input, signal), round)
      parser.endRound()

      for (let i = 0; calls.length; i++) {
        if (i >= MAX_ROUNDS) throw new Error('Too many steps')
        // A recording that led to a tool was real speech, even if <heard> is missing.
        skipped = false
        tools += calls.length
        if (isVoice && !spoke) {
          spoke = true
          const lines = ON_IT[this.lastLang]
          this.timing.wordsAt ??= Date.now()
          this.speaker.say(turn, lines[turn % lines.length]!, this.lastLang)
        }
        const answers: ToolAnswer[] = []
        for (const call of calls) answers.push(await runTool(call, signal))
        calls = await chat.answerTools(answers, round)
        parser.endRound()
      }

      signal.throwIfAborted()
      this.keepPartial = null
      chat.forgetMedia(heard)
      if (skipped) {
        // Noise or speech that was not meant for Sage.
        chat.rollback()
      } else if (parser.text) {
        this.save('sage', parser.text)
      }
      if (this.state !== 'ready') this.setConnection('ready')
    } catch (error) {
      chat.rollback()
      if (isAbort(error, signal)) return
      // Start from the saved text next time, in case the history itself was the problem.
      if (this.turn === turn) this.chat = null
      const e = explainGemini(error)
      if (e instanceof GeminiError) this.setConnection(e.problem)
      emit({ type: 'notice', tone: 'error', title: e.title, body: e.body })
    } finally {
      if (this.turn === turn) {
        this.controller = null
        this.keepPartial = null
        this.speaker.end(turn)
        this.logTiming(turn, isVoice, tools)
        emit({ type: 'partial', text: '' })
        // While the voice is still being made, `speech` or `speech-end` ends the thinking state.
        if (!this.speaker.busy) emit({ type: 'phase', phase: 'idle' })
        forgetCapture()
      }
    }
  }

  /** Waits for the first sound, then notes how long each step took. Numbers only, no words. */
  private logTiming(turn: number, voice: boolean, tools: number): void {
    const { model } = getSettings()
    setTimeout(() => {
      if (turn !== this.turn) return
      const { sentAt, wordsAt, voiceMs, soundAt } = this.timing
      saveTiming({
        model,
        voice,
        tools,
        geminiMs: wordsAt ? wordsAt - sentAt : null,
        voiceMs: voiceMs === undefined ? null : Math.round(voiceMs),
        totalMs: soundAt ? soundAt - sentAt : null
      })
    }, 4000)
  }

  private async parts(
    input: { text: string } | { wav: Uint8Array },
    signal: AbortSignal
  ): Promise<Part[]> {
    const parts: Part[] = []
    const share = await sharedFrame()
    if (share) {
      parts.push(
        { type: 'text', text: `(The user is sharing this window or screen: ${share.name})` },
        { type: 'image', mime: 'image/jpeg', data: share.jpeg }
      )
    }
    const camera = isCameraOn() ? await cameraFrame(signal) : null
    if (camera) {
      parts.push(
        { type: 'text', text: '(The user has the camera on. This is what it sees now.)' },
        { type: 'image', mime: 'image/jpeg', data: camera }
      )
    }
    parts.push(
      'wav' in input
        ? { type: 'audio', mime: 'audio/wav', data: input.wav }
        : { type: 'text', text: input.text }
    )
    return parts
  }

  private save(role: ChatMessage['role'], text: string): void {
    this.conversation ??= conversations.create(text.replace(/\s+/g, ' ').slice(0, 60))
    const message = messages.add(this.conversation, role, text)
    emit({ type: 'message', conversationId: this.conversation, message })
  }

  private backupVoice(): VoiceProvider | null {
    const provider = this.provider
    if (!provider) return null
    return {
      speak: ({ text, mood }, signal) =>
        provider.speak(
          text,
          getSettings().fallbackVoice,
          mood ? MOODS[mood].style : 'calm, warm and gentle',
          signal
        )
    }
  }
}

export const assistant = new Assistant()
