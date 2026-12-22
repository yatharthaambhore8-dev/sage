import { useEffect } from 'react'
import { setSignalSource, type SignalSource } from '../audio/frame'
import { stopMicrophone } from '../audio/microphone'
import { SAGE_STATES, useSage } from '../state/store'

/** A made-up talking rhythm, so sound-driven animation can be checked without real audio. */
const simulated: SignalSource = {
  read(bins, timeMs) {
    const t = timeMs / 1000
    const syllable = Math.max(0, Math.sin(t * 9)) * (0.6 + 0.4 * Math.sin(t * 2.3))
    const level = syllable * (Math.sin(t * 0.9) > -0.6 ? 1 : 0)
    for (let i = 0; i < bins.length; i++) {
      const tilt = 1 - (i / bins.length) * 0.75
      bins[i] = level * tilt * (0.45 + 0.55 * Math.abs(Math.sin(i * 1.7 + t * 7)))
    }
    return level
  }
}

/** Development only: shows each character state without the AI. */
export default function StatePreview() {
  const preview = useSage((s) => s.preview)

  useEffect(() => {
    if (preview !== 'listening' && preview !== 'speaking') return
    setSignalSource('voice', simulated)
    return () => setSignalSource('voice', null)
  }, [preview])

  return (
    <div
      role="group"
      aria-label="State preview, development only"
      className="absolute top-3 left-3 z-10 flex flex-col items-start rounded-[10px] border border-dashed border-line bg-ink/55 p-1.5"
    >
      <span className="label px-1.5 pb-1">Dev preview</span>
      {([null, ...SAGE_STATES] as const).map((state) => (
        <button
          key={state ?? 'live'}
          type="button"
          aria-pressed={preview === state}
          onClick={() => {
            if (state) stopMicrophone()
            useSage.setState({ preview: state })
          }}
          className={`w-full rounded-md px-1.5 py-0.5 text-left text-[13px] ${
            preview === state ? 'bg-accent/18 text-glow' : 'text-muted hover:text-text'
          }`}
        >
          {state ? state[0]!.toUpperCase() + state.slice(1) : 'Live'}
        </button>
      ))}
    </div>
  )
}
