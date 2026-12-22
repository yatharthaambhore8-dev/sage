import { BIN_COUNT, type SignalSource } from './frame'

const LOW_HZ = 90
const HIGH_HZ = 6500
const QUIET_DB = -60
const LOUD_DB = -14

/** Reads real audio passing through an analyser node. */
export function analyserSource(analyser: AnalyserNode): SignalSource {
  const samples = new Float32Array(analyser.fftSize)
  const spectrum = new Uint8Array(analyser.frequencyBinCount)
  const hzPerBin = analyser.context.sampleRate / analyser.fftSize
  const edge = (i: number): number =>
    Math.round((LOW_HZ * (HIGH_HZ / LOW_HZ) ** (i / BIN_COUNT)) / hzPerBin)

  return {
    read(bins) {
      analyser.getByteFrequencyData(spectrum)
      for (let i = 0; i < BIN_COUNT; i++) {
        const from = edge(i)
        const to = Math.max(from + 1, edge(i + 1))
        let peak = 0
        for (let k = from; k < to; k++) peak = Math.max(peak, spectrum[k] ?? 0)
        bins[i] = (peak / 255) ** 1.6
      }

      analyser.getFloatTimeDomainData(samples)
      let sum = 0
      for (const s of samples) sum += s * s
      const db = 20 * Math.log10(Math.sqrt(sum / samples.length) || 1e-6)
      return Math.min(1, Math.max(0, (db - QUIET_DB) / (LOUD_DB - QUIET_DB)))
    }
  }
}
