/** Data shapes shared by the main process and the interface. */

export interface ChatMessage {
  id: number
  role: 'user' | 'sage'
  text: string
  createdAt: number
}

export interface Conversation {
  id: number
  title: string
  updatedAt: number
}

export interface Memory {
  id: number
  text: string
  updatedAt: number
}

export interface Activity {
  id: string
  tool: string
  /** Short plain description, such as "Open Chrome". */
  label: string
  status: 'running' | 'done' | 'failed'
  startedAt: number
  endedAt: number | null
  error: string | null
}

export interface ToolInfo {
  name: string
  title: string
  group: string
  asksFirst: 'always' | 'sometimes' | 'never'
}

export interface Settings {
  model: string
  thinking: 'minimal' | 'low' | 'medium' | 'high'
  userName: string
  personality: string
  /** Speak answers aloud. */
  speak: boolean
  voiceEngine: 'cloned' | 'gemini'
  /** Use the Gemini voice when the cloned voice fails. Sends the reply text to Google. */
  voiceFallback: boolean
  fallbackVoice: string
  speed: number
  expressiveness: number
  micId: string
  speakerId: string
  /** Keep listening after each answer until the mic is turned off. */
  handsFree: boolean
  /** How long a silence has to be before Sage answers. */
  patience: 'quick' | 'normal' | 'patient'
  talkHotkey: string
  stopHotkey: string
  startWithWindows: boolean
  minimizeToTray: boolean
}

export interface ModelInfo {
  id: string
  name: string
}

export type ConnectionState = 'no-key' | 'ready' | 'offline' | 'bad-key' | 'limit' | 'error'

export interface VoiceStatus {
  state: 'not-installed' | 'installing' | 'stopped' | 'starting' | 'ready' | 'error'
  detail: string
  /** 0–1 while installing. */
  progress: number | null
}

export interface ApprovalRequest {
  id: string
  title: string
  /** Exactly what will happen, one fact per line. */
  details: { name: string; value: string }[]
  confirm: string
  danger: boolean
}

export interface Snapshot {
  version: string
  settings: Settings
  hasKey: boolean
  connection: ConnectionState
  voice: VoiceStatus
  tools: ToolInfo[]
  activity: Activity[]
  conversationId: number | null
  messages: ChatMessage[]
  hotkeyProblems: string[]
  sharing: string | null
}

/** Everything the main process can tell the interface. */
export type SageEvent =
  | { type: 'phase'; phase: 'idle' | 'thinking' }
  | { type: 'message'; conversationId: number; message: ChatMessage }
  /** The answer so far, while it is still being written. */
  | { type: 'partial'; text: string }
  | { type: 'conversation'; id: number | null; messages: ChatMessage[] }
  | { type: 'speech'; turn: number; text: string; audio: Uint8Array; speed: number }
  /** No more speech will come for this turn. */
  | { type: 'speech-end'; turn: number }
  | { type: 'silence' }
  | { type: 'notice'; tone: 'info' | 'error'; title: string; body: string }
  | { type: 'activity'; activity: Activity }
  | { type: 'approval'; request: ApprovalRequest }
  | { type: 'approval-closed'; id: string }
  | { type: 'settings'; settings: Settings; hotkeyProblems: string[] }
  | { type: 'connection'; connection: ConnectionState; hasKey: boolean }
  | { type: 'voice'; voice: VoiceStatus }
  | { type: 'memories' }
  | { type: 'talk' }
  | { type: 'stopped' }
  /** The main process needs one camera picture, or is done with the screen. */
  | { type: 'camera-request'; id: string }
  | { type: 'capture'; what: 'screen' | null }
  /** What is being shared now, or null. */
  | { type: 'sharing'; name: string | null }
