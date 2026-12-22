import { useEffect, useRef } from 'react'

export const BIN_COUNT = 40

/** Something that makes sound: the microphone or Sage's voice. */
export interface SignalSource {
  /** Fills `bins` with 0–1 loudness from low to high pitch and returns the overall level, 0–1. */
  read(bins: Float32Array, timeMs: number): number
}

export interface Frame {
  time: number
  /** Seconds since the last frame, capped so a paused window does not jump. */
  dt: number
  level: number
  bins: Float32Array
}

type Listener = (frame: Frame) => void

const listeners = new Set<Listener>()
const frame: Frame = { time: 0, dt: 0, level: 0, bins: new Float32Array(BIN_COUNT) }
const sources: Record<'voice' | 'mic', SignalSource | null> = { voice: null, mic: null }
let handle = 0

/** While Sage talks, her voice drives the animation. Otherwise the microphone does. */
export function setSignalSource(kind: 'voice' | 'mic', next: SignalSource | null): void {
  sources[kind] = next
}

/** Slow, calm motion looks the same at 60 as at 144 frames, and leaves the GPU to the voice. */
const FOCUSED_MS = 12.5
const BACKGROUND_MS = 30

function tick(time: number): void {
  handle = requestAnimationFrame(tick)
  if (time - frame.time < (document.hasFocus() ? FOCUSED_MS : BACKGROUND_MS)) return
  frame.dt = Math.min((time - frame.time) / 1000, 0.05)
  frame.time = time
  const source = sources.voice ?? sources.mic
  if (source) {
    frame.level = source.read(frame.bins, time)
  } else {
    frame.level = 0
    frame.bins.fill(0)
  }
  for (const listener of listeners) listener(frame)
}

/** One shared animation loop, so the sound is measured once and everything moves together. */
export function useFrame(listener: Listener): void {
  const latest = useRef(listener)
  useEffect(() => {
    latest.current = listener
  })
  useEffect(() => {
    const run: Listener = (f) => latest.current(f)
    listeners.add(run)
    if (listeners.size === 1) handle = requestAnimationFrame(tick)
    return () => {
      listeners.delete(run)
      if (listeners.size === 0) cancelAnimationFrame(handle)
    }
  }, [])
}

/** Frame-rate independent smoothing. Higher speed catches up faster. */
export function ease(from: number, to: number, speed: number, dt: number): number {
  return from + (to - from) * (1 - Math.exp(-speed * dt))
}
