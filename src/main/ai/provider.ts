/** What Sage needs from an AI service. Write another class with this shape to switch services. */
export interface AiProvider {
  startChat(options: ChatOptions): AiChat
  /** Throws a FriendlyError when the key does not work. */
  test(): Promise<void>
  /** Opens the connection early, so the next question does not wait for it. */
  warm(): void
  models(): Promise<{ id: string; name: string }[]>
  /** Returns a complete WAV file. */
  speak(text: string, voice: string, style: string, signal: AbortSignal): Promise<Uint8Array>
}

export interface ToolSpec {
  name: string
  description: string
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>
}

export interface ChatOptions {
  past: { role: 'user' | 'sage'; text: string }[]
}

export type Part =
  | { type: 'text'; text: string }
  | { type: 'audio'; mime: 'audio/wav'; data: Uint8Array }
  | { type: 'image'; mime: 'image/jpeg'; data: Uint8Array }

export interface ToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export interface ToolAnswer {
  call: ToolCall
  ok: boolean
  json: unknown
  image?: Uint8Array
}

export interface Round {
  model: string
  thinking: 'minimal' | 'low' | 'medium' | 'high'
  system: string
  tools: ToolSpec[]
  signal: AbortSignal
  onText: (chunk: string) => void
}

/** One conversation. It keeps its own history, so nothing has to be stored on the AI's servers. */
export interface AiChat {
  ask(parts: Part[], round: Round): Promise<ToolCall[]>
  answerTools(answers: ToolAnswer[], round: Round): Promise<ToolCall[]>
  /** Replaces recordings and pictures from finished turns with short text, so they are sent only once. */
  forgetMedia(heard: string | null): void
  /** Takes back an unfinished turn after a stop or an error. */
  rollback(): void
}
