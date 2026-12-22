import type { ModelInfo, Settings } from './types'

/** Good choices for Sage. Always offered, even when Google's list is late or leaves them out. */
export const KNOWN_MODELS: ModelInfo[] = [
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite (fastest)' },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen (smarter)' }
]

export const DEFAULT_SETTINGS: Settings = {
  model: 'gemini-3.5-flash-lite',
  thinking: 'minimal',
  userName: '',
  personality: '',
  speak: true,
  voiceEngine: 'cloned',
  voiceFallback: true,
  fallbackVoice: 'Kore',
  speed: 1,
  expressiveness: 0.5,
  micId: '',
  speakerId: '',
  handsFree: true,
  patience: 'normal',
  talkHotkey: 'Control+Alt+S',
  stopHotkey: 'Control+Alt+X',
  startWithWindows: false,
  minimizeToTray: false
}
