import { expect, test } from 'vitest'
import {
  END_SILENCE_MS,
  toWav,
  UtteranceDetector,
  type Utterance
} from '../src/renderer/src/audio/utterance'

const noise = (level: number): Float32Array =>
  Float32Array.from({ length: 512 }, () => (Math.random() * 2 - 1) * level)

function listen(plan: [ms: number, level: number][], strict = false, wait = END_SILENCE_MS.normal) {
  const found: Utterance[] = []
  let starts = 0
  const detector = new UtteranceDetector(
    { start: () => starts++, end: (u) => found.push(u), drop: () => undefined },
    () => strict,
    () => wait
  )
  let now = 0
  for (const [ms, level] of plan) {
    for (let t = 0; t < ms; t += 32) detector.push(noise(level), (now += 32))
  }
  return { found, starts }
}

test('one sentence with a short pause is one utterance', () => {
  const { found } = listen([
    [1500, 0.002],
    [900, 0.2],
    [700, 0.002],
    [900, 0.2],
    [1500, 0.002]
  ])
  expect(found).toHaveLength(1)
  expect(found[0]!.samples.length / 16000).toBeGreaterThan(2)
  // The end is when speech stopped, not when the silence was noticed.
  expect(Math.abs(found[0]!.endedAt - 4000)).toBeLessThan(120)
})

test('the chosen wait decides when a pause ends the sentence', () => {
  const plan: [number, number][] = [
    [1500, 0.002],
    [900, 0.2],
    [1200, 0.002],
    [900, 0.2],
    [2000, 0.002]
  ]
  expect(listen(plan).found).toHaveLength(2)
  expect(listen(plan, false, END_SILENCE_MS.patient).found).toHaveLength(1)
})

test('steady noise, a click and silence are ignored', () => {
  expect(listen([[6000, 0.004]]).found).toHaveLength(0)
  expect(
    listen([
      [1500, 0.002],
      [64, 0.5],
      [1500, 0.002]
    ]).found
  ).toHaveLength(0)
  expect(listen([[3000, 0]]).starts).toBe(0)
})

test('while Sage talks, quiet echo does not interrupt her but clear speech does', () => {
  expect(
    listen(
      [
        [1000, 0.0005],
        [3000, 0.008],
        [1000, 0.0005]
      ],
      true
    ).starts
  ).toBe(0)
  expect(
    listen(
      [
        [1000, 0.0005],
        [800, 0.2],
        [1000, 0.0005]
      ],
      true
    ).starts
  ).toBe(1)
})

test('the recording is a valid 16 kHz WAV', () => {
  const wav = Buffer.from(toWav(new Float32Array([0, 1, -1, 2])))
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
  expect(wav.readUInt32LE(24)).toBe(16000)
  expect(wav.length).toBe(44 + 8)
  expect(wav.readInt16LE(50)).toBe(32767)
})
