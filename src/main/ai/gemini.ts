import { GoogleGenAI } from '@google/genai'
import { FriendlyError, isAbort } from '../errors'
import type { AiChat, AiProvider, ChatOptions, Part, Round, ToolAnswer, ToolCall } from './provider'

const TTS_MODEL = 'gemini-3.8-flash-lite-tts'
const MAX_STEPS = 80

type Content =
  | { type: 'text'; text: string }
  | { type: 'audio'; data: string; mime_type: 'audio/wav' }
  | { type: 'image'; data: string; mime_type: 'image/jpeg' }

/** Steps of the Interactions API. They are sent back exactly as they were received. */
type Step =
  | { type: 'user_input'; content: Content[] }
  | { type: 'model_output'; content: Content[] }
  | { type: 'thought'; signature?: string; summary?: unknown[] }
  | {
      type: 'function_call'
      id: string
      name: string
      arguments: Record<string, unknown>
      signature?: string
    }
  | {
      type: 'function_result'
      call_id: string
      name: string
      is_error: boolean
      result: Content[]
    }

interface StreamEvent {
  event_type: string
  index?: number
  step?: Step & Record<string, unknown>
  delta?: { type: string; text?: string; signature?: string; arguments?: string; content?: unknown }
  error?: { code?: string; message?: string }
}

const base64 = (data: Uint8Array): string => Buffer.from(data).toString('base64')

const toContent = (part: Part): Content =>
  part.type === 'text'
    ? part
    : part.type === 'audio'
      ? { type: 'audio', data: base64(part.data), mime_type: part.mime }
      : { type: 'image', data: base64(part.data), mime_type: part.mime }

/** Only some models can skip thinking almost completely. The others start at "low". */
const thinkingLevel = ({ model, thinking }: Round): Round['thinking'] =>
  thinking === 'minimal' && !/flash-lite|3\.6-flash|3-flash/.test(model) ? 'low' : thinking

export type GeminiProblem = 'bad-key' | 'limit' | 'offline' | 'error'

export class GeminiError extends FriendlyError {
  constructor(
    readonly problem: GeminiProblem,
    title: string,
    body: string
  ) {
    super(title, body)
  }
}

/** Turns an API or network failure into something worth reading. Never includes the key. */
export function explainGemini(error: unknown): FriendlyError {
  if (error instanceof FriendlyError) return error
  const e = error as { status?: number; statusCode?: number; message?: string; code?: string }
  const status = e.status ?? e.statusCode ?? 0
  const text = `${e.code ?? ''} ${e.message ?? ''}`.toLowerCase()

  if (status === 401 || /api key not valid|api_key_invalid|authentication/.test(text)) {
    return new GeminiError(
      'bad-key',
      "The Gemini key doesn't work",
      'Open Settings and paste the key again. You can make a new one at aistudio.google.com/apikey.'
    )
  }
  if (status === 402 || status === 403) {
    return new GeminiError(
      'bad-key',
      "This Gemini key isn't allowed to do that",
      'Check the key and its project in Google AI Studio, or use another key.'
    )
  }
  if (status === 429) {
    const daily = text.includes('quota_exceeded') || text.includes('perday')
    return new GeminiError(
      'limit',
      daily ? "Today's free Gemini limit is used up" : 'Too many Gemini requests',
      daily
        ? 'It resets tomorrow. You can also pick another model in Settings.'
        : 'Wait a minute and try again.'
    )
  }
  if (status === 404) {
    return new GeminiError(
      'error',
      "That Gemini model isn't available",
      'Pick another model in Settings.'
    )
  }
  if (status >= 500) {
    return new GeminiError('error', 'Gemini is busy right now', 'Try again in a moment.')
  }
  if (/safety|prohibited|blocked|spii|blocklist/.test(text)) {
    return new GeminiError('error', 'Gemini refused this request', 'Try asking in a different way.')
  }
  if (status === 0 && /fetch failed|connection|network|enotfound|econn|timed? ?out/.test(text)) {
    return new GeminiError(
      'offline',
      "Sage can't reach Gemini",
      'Check the internet connection and try again.'
    )
  }
  return new GeminiError(
    'error',
    'Gemini could not answer',
    `Try again. If it keeps happening, pick another model in Settings.${status ? ` (Error ${status})` : ''}`
  )
}

class GeminiChat implements AiChat {
  private steps: Step[]
  private mark = 0

  constructor(
    private readonly client: GoogleGenAI,
    { past }: ChatOptions
  ) {
    this.steps = past.map(({ role, text }) => ({
      type: role === 'user' ? 'user_input' : 'model_output',
      content: [{ type: 'text', text }]
    }))
  }

  ask(parts: Part[], round: Round): Promise<ToolCall[]> {
    this.trim()
    this.mark = this.steps.length
    this.steps.push({ type: 'user_input', content: parts.map(toContent) })
    return this.run(round)
  }

  answerTools(answers: ToolAnswer[], round: Round): Promise<ToolCall[]> {
    for (const { call, ok, json, image } of answers) {
      const result: Content[] = [{ type: 'text', text: JSON.stringify(json) }]
      if (image) result.push(toContent({ type: 'image', mime: 'image/jpeg', data: image }))
      this.steps.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        is_error: !ok,
        result
      })
    }
    return this.run(round)
  }

  forgetMedia(heard: string | null): void {
    for (const step of this.steps) {
      const content =
        step.type === 'user_input'
          ? step.content
          : step.type === 'function_result'
            ? step.result
            : null
      content?.forEach((c, i) => {
        if (c.type === 'audio') content[i] = { type: 'text', text: heard ?? '(voice message)' }
        if (c.type === 'image') content[i] = { type: 'text', text: '(picture seen earlier)' }
      })
    }
  }

  rollback(): void {
    this.steps.length = this.mark
  }

  /** Drops the oldest turns, always cutting where a user turn starts. */
  private trim(): void {
    if (this.steps.length <= MAX_STEPS) return
    const from = this.steps.findIndex(
      (s, i) => i >= this.steps.length - MAX_STEPS / 2 && s.type === 'user_input'
    )
    if (from > 0) this.steps.splice(0, from)
  }

  private async run(round: Round): Promise<ToolCall[]> {
    const received: Step[] = []
    try {
      const stream = (await this.client.interactions.create(
        {
          model: round.model,
          input: this.steps,
          system_instruction: round.system,
          tools: round.tools.map((t) => ({ type: 'function', ...t })),
          generation_config: { thinking_level: thinkingLevel(round), max_output_tokens: 8192 },
          // History stays on this PC, not on Google's servers.
          store: false,
          stream: true,
          // Sage's answers are short. A broken stream is reported, never silently asked twice.
          automatic_continuation: false
        } as never,
        { signal: round.signal, retries: { strategy: 'none' } } as never
      )) as unknown as AsyncIterable<StreamEvent>

      const open = new Map<number, { step: Step; args: string }>()
      for await (const event of stream) {
        if (round.signal.aborted) break
        if (event.event_type === 'error') {
          throw Object.assign(new Error(event.error?.message ?? 'stream error'), {
            code: event.error?.code
          })
        }
        const index = event.index ?? 0
        if (event.event_type === 'step.start' && event.step) {
          const step = structuredClone(event.step) as Step
          if (step.type === 'model_output') {
            step.content ??= []
            for (const c of step.content) if (c.type === 'text' && c.text) round.onText(c.text)
          }
          open.set(index, { step, args: '' })
          received.push(step)
        } else if (event.event_type === 'step.delta' && event.delta) {
          const entry = open.get(index)
          if (entry) this.apply(entry, event.delta, round)
        } else if (event.event_type === 'step.stop') {
          const entry = open.get(index)
          if (entry?.step.type === 'function_call' && entry.args) {
            entry.step.arguments = JSON.parse(entry.args) as Record<string, unknown>
          }
        }
      }
      round.signal.throwIfAborted()
    } catch (error) {
      if (isAbort(error, round.signal)) throw error
      throw explainGemini(error)
    }

    this.steps.push(...received)
    return received
      .filter((s) => s.type === 'function_call')
      .map((s) => ({ id: s.id, name: s.name, args: s.arguments ?? {} }))
  }

  private apply(
    entry: { step: Step; args: string },
    delta: NonNullable<StreamEvent['delta']>,
    round: Round
  ): void {
    const { step } = entry
    if (delta.type === 'text' && step.type === 'model_output') {
      const text = delta.text ?? ''
      const last = step.content.at(-1)
      if (last?.type === 'text') last.text += text
      else step.content.push({ type: 'text', text })
      round.onText(text)
    } else if (delta.type === 'thought_signature' && step.type === 'thought') {
      step.signature = (step.signature ?? '') + (delta.signature ?? '')
    } else if (delta.type === 'thought_summary' && step.type === 'thought') {
      step.summary = [...(step.summary ?? []), delta.content]
    } else if (delta.type === 'arguments_delta') {
      entry.args += delta.arguments ?? ''
    }
  }
}

export class GeminiProvider implements AiProvider {
  private readonly client: GoogleGenAI

  constructor(apiKey: string) {
    this.client = new GoogleGenAI({ apiKey })
  }

  startChat(options: ChatOptions): AiChat {
    return new GeminiChat(this.client, options)
  }

  async test(): Promise<void> {
    await this.models()
  }

  warm(): void {
    void this.client.models.get({ model: 'gemini-3.5-flash-lite' }).catch(() => undefined)
  }

  async models(): Promise<{ id: string; name: string }[]> {
    try {
      const found: { id: string; name: string }[] = []
      for await (const model of await this.client.models.list({ config: { pageSize: 200 } })) {
        const id = model.name?.replace(/^models\//, '') ?? ''
        // Only general chat models. Voice, picture, live and research models can't run Sage.
        const usable =
          /^gemini-(\d|flash|pro)/.test(id) &&
          !/tts|image|live|audio|embedding|robotics|computer|transcribe|translate|omni|nano/.test(
            id
          )
        if (usable) found.push({ id, name: model.displayName ?? id })
      }
      return found
    } catch (error) {
      throw explainGemini(error)
    }
  }

  async speak(
    text: string,
    voice: string,
    style: string,
    signal: AbortSignal
  ): Promise<Uint8Array> {
    try {
      const reply = (await this.client.interactions.create(
        {
          model: TTS_MODEL,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text,
                  annotations: [{ type: 'speech_metadata', style }]
                }
              ]
            }
          ],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ voice }] },
          store: false
        } as never,
        { signal, retries: { strategy: 'none' } } as never
      )) as unknown as { steps?: { type: string; content?: { type: string; data?: string }[] }[] }
      const audio = reply.steps
        ?.flatMap((s) => (s.type === 'model_output' ? (s.content ?? []) : []))
        .find((c) => c.type === 'audio' && c.data)
      if (!audio?.data) throw new Error('no audio returned')
      return new Uint8Array(Buffer.from(audio.data, 'base64'))
    } catch (error) {
      if (isAbort(error, signal)) throw error
      throw explainGemini(error)
    }
  }
}
