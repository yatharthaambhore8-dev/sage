import type { SageEvent } from '../../../shared/types'
import { grabCameraFrame } from '../audio/camera'
import { afterStop, startMicrophone, toggleMicrophone } from '../audio/microphone'
import { player } from '../audio/player'
import { call } from '../lib/api'
import { dismissNotice, showError, showInfo, useSage } from './store'

const set = useSage.setState
const get = useSage.getState

function handle(event: SageEvent): void {
  switch (event.type) {
    case 'phase':
      // A new turn makes the last problem old news.
      if (event.phase === 'thinking') dismissNotice()
      return set({ thinking: event.phase === 'thinking' })
    case 'message': {
      const { message, conversationId } = event
      return set((s) => ({
        conversationId,
        messages: [...s.messages, message],
        partial: message.role === 'sage' ? '' : s.partial
      }))
    }
    case 'partial':
      return set({ partial: event.text })
    case 'conversation':
      return set({ conversationId: event.id, messages: event.messages, partial: '' })
    case 'speech':
      return player.add({ audio: event.audio, speed: event.speed })
    case 'speech-end':
      player.end()
      player.measureFrom(null)
      return set({ thinking: false })
    case 'silence':
      return player.silence()
    case 'notice':
      return (event.tone === 'error' ? showError : showInfo)(event.title, event.body)
    case 'activity': {
      const { activity } = event
      return set((s) => ({
        activity: s.activity.some((a) => a.id === activity.id)
          ? s.activity.map((a) => (a.id === activity.id ? activity : a))
          : [activity, ...s.activity].slice(0, 100)
      }))
    }
    case 'approval':
      return set((s) => ({ approvals: [...s.approvals, event.request] }))
    case 'approval-closed':
      return set((s) => ({ approvals: s.approvals.filter((a) => a.id !== event.id) }))
    case 'settings':
      return set({ settings: event.settings, hotkeyProblems: event.hotkeyProblems })
    case 'connection':
      return set({ connection: event.connection, hasKey: event.hasKey })
    case 'voice':
      return set({ voice: event.voice })
    case 'memories':
      return set((s) => ({ memoryVersion: s.memoryVersion + 1 }))
    case 'talk':
      // The hotkey interrupts Sage first, and only then toggles the mic.
      if (get().speaking) {
        player.silence()
        void call('chat:interrupt')
        if (get().mic === 'off') void startMicrophone()
        return
      }
      return toggleMicrophone()
    case 'stopped':
      return afterStop()
    case 'camera-request':
      void grabCameraFrame().then((jpeg) => call('camera:frame', { id: event.id, jpeg }))
      return
    case 'capture':
      return set({ capturing: event.what !== null })
    case 'sharing':
      return set({ sharing: event.name })
  }
}

/** Loads the current state, then follows every change. */
export function connect(): () => void {
  const stop = window.sage.onEvent(handle)
  // After a reload the camera is off, whatever the main process remembers.
  void call('camera:state', { on: false })
  void call('app:snapshot').then((s) => s && set(s))
  return stop
}
