import { z } from 'zod'
import type {
  Activity,
  ChatMessage,
  Conversation,
  Memory,
  ModelInfo,
  SageEvent,
  Snapshot
} from './types'

export const EVENT_CHANNEL = 'sage:event'

const MAX_AUDIO = 12_000_000
const MAX_IMAGE = 8_000_000
const bytes = (max: number): z.ZodType<Uint8Array> =>
  z.custom<Uint8Array>((v) => v instanceof Uint8Array && v.byteLength > 0 && v.byteLength <= max)

const id = z.number().int().positive()
const none = z.undefined()

export const settingsPatch = z
  .object({
    model: z.string().regex(/^[\w.-]{3,80}$/),
    thinking: z.enum(['minimal', 'low', 'medium', 'high']),
    userName: z.string().max(60),
    personality: z.string().max(1500),
    speak: z.boolean(),
    voiceEngine: z.enum(['cloned', 'gemini']),
    voiceFallback: z.boolean(),
    fallbackVoice: z.string().regex(/^[A-Za-z]{2,30}$/),
    speed: z.number().min(0.8).max(1.3),
    expressiveness: z.number().min(0.25).max(1),
    micId: z.string().max(200),
    speakerId: z.string().max(200),
    handsFree: z.boolean(),
    patience: z.enum(['quick', 'normal', 'patient']),
    talkHotkey: z.string().max(60),
    stopHotkey: z.string().max(60),
    startWithWindows: z.boolean(),
    minimizeToTray: z.boolean()
  })
  .partial()
  .strict()

/** Every request the interface may make. Anything that does not match its schema is refused. */
export const COMMANDS = {
  'window:minimize': none,
  'window:toggle-maximize': none,
  'window:close': none,
  'window:is-maximized': none,

  'app:snapshot': none,
  'app:stop': none,

  'chat:send': z.object({ text: z.string().trim().min(1).max(8000) }).strict(),
  'chat:voice': z.object({ wav: bytes(MAX_AUDIO) }).strict(),
  /** The user started talking. The question itself comes later. */
  'chat:warm': none,
  /** The user started talking over Sage. */
  'chat:interrupt': none,
  'chat:new': none,
  'chat:open': z.object({ id }).strict(),
  'chat:list': z.object({ search: z.string().max(200) }).strict(),
  'chat:delete': z.object({ id }).strict(),
  'chat:clear': none,

  'share:stop': none,
  'share:sources': none,
  'share:start': z.object({ id: z.string().max(200) }).strict(),
  'camera:state': z.object({ on: z.boolean() }).strict(),
  'camera:frame': z.object({ id: z.string().max(60), jpeg: bytes(MAX_IMAGE).nullable() }).strict(),

  'approval:answer': z.object({ id: z.string().max(60), allow: z.boolean() }).strict(),

  'memory:list': z.object({ search: z.string().max(200) }).strict(),
  'memory:save': z.object({ id: id.nullable(), text: z.string().trim().min(1).max(500) }).strict(),
  'memory:delete': z.object({ id }).strict(),

  'settings:update': settingsPatch,
  'settings:set-key': z.object({ key: z.string().trim().max(400) }).strict(),
  'settings:test-key': none,
  'settings:models': none,

  'voice:install': none,
  'voice:cancel-install': none,
  'voice:preview': none,
  'voice:replace-reference': none,
  'activity:clear': none
} as const

export interface Results {
  'window:is-maximized': boolean
  'app:snapshot': Snapshot
  'chat:list': Conversation[]
  'share:sources': { id: string; name: string; thumbnail: Uint8Array }[]
  'share:start': boolean
  'memory:list': Memory[]
  'settings:test-key': { ok: boolean; message: string }
  'settings:models': ModelInfo[]
  'voice:replace-reference': boolean
}

export type CommandName = keyof typeof COMMANDS
export type CommandInput<K extends CommandName> = z.infer<(typeof COMMANDS)[K]>
export type CommandResult<K extends CommandName> = K extends keyof Results ? Results[K] : void

export type CommandArgs<K extends CommandName> =
  CommandInput<K> extends undefined ? [] : [input: CommandInput<K>]

/** The only thing the page can reach. */
export interface SageApi {
  call<K extends CommandName>(name: K, ...args: CommandArgs<K>): Promise<CommandResult<K>>
  onEvent(listener: (event: SageEvent) => void): () => void
  onMaximizedChanged(listener: (maximized: boolean) => void): () => void
}

export const MAXIMIZED_CHANNEL = 'window:maximized-changed'
export type { Activity, ChatMessage }
