import { appendFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

export interface Timing {
  model: string
  voice: boolean
  tools: number
  /** From sending the question to the first words. */
  geminiMs: number | null
  /** Making the first sentence. Near zero when it was prepared. */
  voiceMs: number | null
  totalMs: number | null
}

/** A small local list of response times, to find out what is slow. It never contains any text. */
export function saveTiming(timing: Timing): void {
  const file = join(app.getPath('userData'), 'timings.log')
  const line = `${JSON.stringify({ at: new Date().toISOString(), ...timing })}\n`
  try {
    const big = (statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 200_000
    if (big) writeFileSync(file, line)
    else appendFileSync(file, line)
  } catch {
    // Only a diagnostic. Never disturb an answer for it.
  }
}
