import { create } from 'zustand'
import { DEFAULT_SETTINGS } from '../../../shared/defaults'
import type {
  Activity,
  ApprovalRequest,
  ChatMessage,
  ConnectionState,
  Settings,
  ToolInfo,
  VoiceStatus
} from '../../../shared/types'

export const SAGE_STATES = ['idle', 'listening', 'thinking', 'speaking', 'error'] as const
export type SageState = (typeof SAGE_STATES)[number]
export type View = 'chat' | 'memory' | 'tools' | 'settings'

export interface Notice {
  id: number
  tone: 'info' | 'error'
  title: string
  body: string
}

interface SageStore {
  mic: 'off' | 'starting' | 'on'
  /** The user is talking right now. */
  hearing: boolean
  speaking: boolean
  thinking: boolean
  /** True for a moment after something goes wrong. */
  fault: boolean
  /** Development-only override from the state preview switch. */
  preview: SageState | null

  view: View
  /** The left panel is open and shows `view`. */
  panelOpen: boolean
  notice: Notice | null
  approvals: ApprovalRequest[]
  /** Open picker for sharing a screen or window. */
  picking: boolean
  sharing: string | null
  camera: MediaStream | null
  /** A single picture of the screen is being taken. */
  capturing: boolean

  online: boolean
  version: string
  connection: ConnectionState
  hasKey: boolean
  voice: VoiceStatus
  settings: Settings
  hotkeyProblems: string[]
  tools: ToolInfo[]
  activity: Activity[]
  conversationId: number | null
  messages: ChatMessage[]
  /** Sage's answer while it is being written. */
  partial: string
  /** Goes up when memories change. */
  memoryVersion: number
  /** Milliseconds from the end of the user's speech to Sage's first sound. Measured, never estimated. */
  lastDelay: number | null
}

export const useSage = create<SageStore>(() => ({
  mic: 'off',
  hearing: false,
  speaking: false,
  thinking: false,
  fault: false,
  preview: null,
  view: 'chat',
  panelOpen: true,
  notice: null,
  approvals: [],
  picking: false,
  sharing: null,
  camera: null,
  capturing: false,
  online: navigator.onLine,
  version: '',
  connection: 'no-key',
  hasKey: false,
  voice: { state: 'stopped', detail: '', progress: null },
  settings: DEFAULT_SETTINGS,
  hotkeyProblems: [],
  tools: [],
  activity: [],
  conversationId: null,
  messages: [],
  partial: '',
  memoryVersion: 0,
  lastDelay: null
}))

export function selectState(s: SageStore): SageState {
  if (s.preview) return s.preview
  if (s.fault) return 'error'
  if (s.speaking) return 'speaking'
  if (s.thinking) return 'thinking'
  return s.mic === 'on' ? 'listening' : 'idle'
}

const set = useSage.setState
const FAULT_MS = 2600
const INFO_MS = 6000

let nextNoticeId = 1
let faultTimer: number | undefined
let noticeTimer: number | undefined

export function dismissNotice(): void {
  window.clearTimeout(noticeTimer)
  set({ notice: null, fault: false })
}

export function showInfo(title: string, body: string): void {
  window.clearTimeout(noticeTimer)
  set({ notice: { id: nextNoticeId++, tone: 'info', title, body } })
  noticeTimer = window.setTimeout(dismissNotice, INFO_MS)
}

/** Errors stay on screen until dismissed. Only the red tint is brief. */
export function showError(title: string, body: string): void {
  window.clearTimeout(noticeTimer)
  window.clearTimeout(faultTimer)
  set({ fault: true, notice: { id: nextNoticeId++, tone: 'error', title, body } })
  faultTimer = window.setTimeout(() => set({ fault: false }), FAULT_MS)
}

window.addEventListener('online', () => set({ online: true }))
window.addEventListener('offline', () => set({ online: false }))

/** Opens a section in the left panel, or closes it when it is already showing. */
export function toggleView(view: View): void {
  set((s) => (s.panelOpen && s.view === view ? { panelOpen: false } : { panelOpen: true, view }))
}
