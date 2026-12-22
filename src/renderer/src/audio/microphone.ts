import { call } from '../lib/api'
import { showError, showInfo, useSage } from '../state/store'
import { analyserSource } from './analyser'
import { stopCamera } from './camera'
import workletUrl from './capture.worklet.js?url'
import { setSignalSource } from './frame'
import { player } from './player'
import { END_SILENCE_MS, SAMPLE_RATE, toWav, UtteranceDetector } from './utterance'

let stream: MediaStream | null = null
let context: AudioContext | null = null
let detector: UtteranceDetector | null = null
/** Goes up on every start and stop, so a slow start cannot switch on a mic that was stopped. */
let attempt = 0
let warmTimer: number | undefined

function release(): void {
  attempt++
  detector = null
  window.clearInterval(warmTimer)
  stream?.getTracks().forEach((track) => {
    track.onended = null
    track.stop()
  })
  void context?.close()
  stream = null
  context = null
  setSignalSource('mic', null)
}

export function stopMicrophone(): void {
  release()
  useSage.setState({ mic: 'off', hearing: false })
}

function explain(error: unknown): [title: string, body: string] {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return ['No microphone found', 'Plug in a microphone or headset, then press the mic again.']
  }
  if (name === 'NotAllowedError') {
    return [
      'Windows is blocking the microphone',
      'Open Windows Settings > Privacy & security > Microphone and allow desktop apps.'
    ]
  }
  if (name === 'NotReadableError') {
    return [
      "The microphone can't be opened",
      'Another app may be using it, or Windows is blocking it. Close that app or check Microphone privacy settings.'
    ]
  }
  return ["The microphone didn't start", 'Reconnect it and press the mic again.']
}

function createDetector(): UtteranceDetector {
  return new UtteranceDetector(
    {
      start() {
        // An open approval waits for a click. Background talk must not cancel it.
        if (useSage.getState().approvals.length) return
        useSage.setState({ hearing: true })
        // Get everything ready while the user is still talking. Idle connections close quickly.
        void call('chat:warm')
        window.clearInterval(warmTimer)
        warmTimer = window.setInterval(() => void call('chat:warm'), 3000)
        // Talking over Sage stops her at once.
        if (useSage.getState().speaking) {
          player.silence()
          void call('chat:interrupt')
        }
      },
      drop() {
        window.clearInterval(warmTimer)
        useSage.setState({ hearing: false })
      },
      end({ samples, endedAt }) {
        window.clearInterval(warmTimer)
        useSage.setState({ hearing: false })
        if (useSage.getState().approvals.length) return
        player.measureFrom(endedAt)
        void call('chat:voice', { wav: toWav(samples) })
        if (!useSage.getState().settings.handsFree) stopMicrophone()
      }
    },
    // Noise must not cut off an answer that is being prepared or spoken.
    () => useSage.getState().speaking || useSage.getState().thinking,
    () => END_SILENCE_MS[useSage.getState().settings.patience]
  )
}

export async function startMicrophone(): Promise<void> {
  if (!useSage.getState().hasKey) {
    showInfo(
      'This is only a microphone check for now',
      'To talk with Sage, add your Gemini key in Settings.'
    )
  }
  release()
  const mine = attempt
  useSage.setState({ mic: 'starting', preview: null })
  const { micId } = useSage.getState().settings
  const open = (deviceId?: string): Promise<MediaStream> =>
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {})
      }
    })
  try {
    // The saved microphone may be unplugged. Use the Windows default then.
    const next = await (micId ? open(micId).catch(() => open()) : open())
    if (mine !== attempt) {
      next.getTracks().forEach((track) => track.stop())
      return
    }
    stream = next
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
    context = ctx
    await ctx.audioWorklet.addModule(workletUrl)
    if (mine !== attempt) return
    const input = ctx.createMediaStreamSource(next)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.6
    input.connect(analyser)
    const capture = new AudioWorkletNode(ctx, 'sage-capture', { numberOfOutputs: 0 })
    input.connect(capture)
    detector = createDetector()
    const own = detector
    capture.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      // Without a key this is a microphone check. Nothing is recorded or sent.
      if (detector === own && useSage.getState().hasKey) own.push(data, performance.now())
    }
    next.getAudioTracks()[0]!.onended = () => {
      stopMicrophone()
      showError('The microphone was disconnected', 'Reconnect it and press the mic again.')
    }
    setSignalSource('mic', analyserSource(analyser))
    useSage.setState({ mic: 'on' })
  } catch (error) {
    if (mine !== attempt) return
    stopMicrophone()
    showError(...explain(error))
  }
}

export function toggleMicrophone(): void {
  if (useSage.getState().mic === 'off') {
    void startMicrophone()
    return
  }
  // Pressing the button in the middle of a sentence sends what was said so far.
  detector?.finish(performance.now())
  stopMicrophone()
}

/** Silences Sage here at once. The main process stops the rest and reports back. */
export function emergencyStop(): void {
  player.silence()
  stopMicrophone()
  void call('app:stop')
}

/** Runs for the red button and for the global hotkey. */
export function afterStop(): void {
  player.silence()
  player.measureFrom(null)
  stopMicrophone()
  stopCamera()
  useSage.setState({ preview: null, picking: false, thinking: false, partial: '', approvals: [] })
  showInfo('Everything stopped', 'Microphone, camera and sharing are off, and nothing is running.')
}
