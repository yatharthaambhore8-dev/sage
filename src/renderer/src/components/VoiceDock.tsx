import { Mic } from 'lucide-react'
import { useRef } from 'react'
import { BIN_COUNT, ease, useFrame } from '../audio/frame'
import { toggleMicrophone } from '../audio/microphone'
import { fitCanvas, useElementSize } from '../lib/canvas'
import { useSage } from '../state/store'

const STEP = 6
const BAR = 2.5
/** Space kept clear for the mic button. */
const GAP = 58

/** Sound runs outward from the mic button: low pitch near it, high pitch at the ends. */
function Waveform() {
  const ref = useRef<HTMLCanvasElement>(null)
  const size = useElementSize(ref)
  const heights = useRef(new Float32Array(BIN_COUNT))

  useFrame(({ bins, dt }) => {
    const canvas = ref.current
    const { width: w, height: h } = size.current
    if (!canvas || !w) return
    const ctx = fitCanvas(canvas, w, h)
    const span = w / 2 - GAP
    const bars = Math.floor(span / STEP)
    ctx.fillStyle = '#5EEAD4'

    for (let i = 0; i < BIN_COUNT; i++) {
      const target = bins[i]!
      const now = heights.current[i]!
      heights.current[i] = ease(now, target, target > now ? 26 : 9, dt)
    }
    for (let i = 0; i < bars; i++) {
      const at = (i / bars) * (BIN_COUNT - 1)
      const low = Math.floor(at)
      const a = heights.current[low]!
      const b = heights.current[Math.min(low + 1, BIN_COUNT - 1)]!
      const fade = 1 - i / bars
      const value = (a + (b - a) * (at - low)) * (0.35 + 0.65 * fade)
      const bar = Math.max(BAR, value * (h - 6))
      ctx.globalAlpha = (0.22 + 0.78 * Math.min(1, value * 2.2)) * Math.min(1, fade * 4)
      for (const side of [-1, 1]) {
        const x = w / 2 + side * (GAP + i * STEP) - BAR / 2
        ctx.beginPath()
        ctx.roundRect(x, (h - bar) / 2, BAR, bar, BAR / 2)
        ctx.fill()
      }
    }
  })

  return <canvas ref={ref} className="absolute inset-0 size-full" aria-hidden />
}

export function VoiceDock() {
  const mic = useSage((s) => s.mic)
  const button = useRef<HTMLButtonElement>(null)
  const level = useRef(0)

  useFrame((frame) => {
    level.current = ease(level.current, frame.level, frame.level > level.current ? 18 : 6, frame.dt)
    button.current?.style.setProperty('--level', level.current.toFixed(3))
  })

  const on = mic !== 'off'
  return (
    <div className="relative mt-3 grid h-[84px] shrink-0 place-items-center">
      <Waveform />
      <button
        ref={button}
        type="button"
        aria-label={on ? 'Turn off microphone' : 'Turn on microphone'}
        aria-pressed={on}
        onClick={toggleMicrophone}
        className={`mic-button relative grid size-[72px] place-items-center rounded-full border transition-colors ${
          on
            ? 'border-glow bg-accent text-ink'
            : 'border-accent/50 bg-[#0c2024] text-glow hover:bg-[#113036]'
        } ${mic === 'starting' ? 'opacity-70' : ''}`}
      >
        <Mic size={28} strokeWidth={1.7} aria-hidden />
      </button>
    </div>
  )
}
