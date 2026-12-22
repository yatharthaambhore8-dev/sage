import { useMemo, useRef } from 'react'
import { ease, useFrame } from '../audio/frame'
import { fitCanvas, useElementSize } from '../lib/canvas'
import type { SageState } from '../state/store'

const PETALS = 7
const MOTES = 46

interface Petal {
  x: number
  y: number
  size: number
  fall: number
  sway: number
  phase: number
  spin: number
  alpha: number
}

const random = (min: number, max: number): number => min + Math.random() * (max - min)

/** Petals keep to the sides, so they never sit on Sage's face. */
const sideX = (): number => (Math.random() < 0.5 ? random(0, 0.24) : random(0.78, 1))

function newPetal(y: number): Petal {
  const size = random(7, 17)
  return {
    x: sideX(),
    y,
    size,
    fall: 0.01 + size * 0.0011,
    sway: random(8, 22),
    phase: random(0, Math.PI * 2),
    spin: random(-0.35, 0.35),
    alpha: random(0.45, 0.85)
  }
}

function drawPetal(ctx: CanvasRenderingContext2D, p: Petal, x: number, y: number, t: number): void {
  const s = p.size
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(p.phase + t * p.spin)
  // Narrowing one axis reads as the petal turning in the air.
  ctx.scale(1, 0.45 + 0.4 * Math.abs(Math.sin(p.phase + t * 0.5)))
  const shade = ctx.createLinearGradient(-s, 0, s, 0)
  shade.addColorStop(0, '#a9a6c4')
  shade.addColorStop(0.6, '#f3f0f8')
  ctx.fillStyle = shade
  ctx.globalAlpha = p.alpha * Math.min(1, (1.04 - p.y) * 4, (p.y + 0.06) * 8)
  ctx.beginPath()
  ctx.moveTo(-s, 0)
  ctx.bezierCurveTo(-s * 0.4, -s * 0.8, s * 0.6, -s * 0.7, s, -s * 0.1)
  ctx.lineTo(s * 0.8, s * 0.08)
  ctx.bezierCurveTo(s * 0.5, s * 0.7, -s * 0.5, s * 0.5, -s, 0)
  ctx.fill()
  ctx.restore()
}

/** A soft point of light, drawn once and reused for every particle. */
function lightSprite(): OffscreenCanvas {
  const sprite = new OffscreenCanvas(64, 64)
  const ctx = sprite.getContext('2d')!
  const light = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  light.addColorStop(0, 'rgba(225, 255, 250, 1)')
  light.addColorStop(0.12, 'rgba(94, 234, 212, 0.85)')
  light.addColorStop(0.35, 'rgba(45, 212, 191, 0.2)')
  light.addColorStop(1, 'rgba(45, 212, 191, 0)')
  ctx.fillStyle = light
  ctx.fillRect(0, 0, 64, 64)
  return sprite
}

/** Floating petals, plus the light particles that drift up while Sage is thinking. */
export function Atmosphere({ state, still }: { state: SageState; still: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const size = useElementSize(ref)
  const thinking = useRef(0)
  const sprite = useMemo(lightSprite, [])
  const petals = useMemo(() => Array.from({ length: PETALS }, (_, i) => newPetal(i / PETALS)), [])
  const motes = useMemo(
    () =>
      Array.from({ length: MOTES }, () => ({
        x: random(0.08, 0.92),
        y: Math.random(),
        r: random(0.8, 2.4),
        rise: random(0.03, 0.09),
        phase: random(0, Math.PI * 2)
      })),
    []
  )

  useFrame(({ time, dt }) => {
    const canvas = ref.current
    const { width: w, height: h } = size.current
    if (!canvas || !w) return
    const ctx = fitCanvas(canvas, w, h)
    const t = still ? 0 : time / 1000
    const step = still ? 0 : dt

    petals.forEach((p, i) => {
      p.y += p.fall * step
      if (p.y > 1.04) petals[i] = p = newPetal(-0.05)
      drawPetal(ctx, p, p.x * w + Math.sin(t * 0.6 + p.phase) * p.sway, p.y * h, t)
    })

    thinking.current = ease(thinking.current, state === 'thinking' ? 1 : 0, 2.5, dt)
    if (thinking.current < 0.01) return
    for (const m of motes) {
      m.y -= m.rise * step
      if (m.y < -0.02) m.y = 1
      const twinkle = 0.55 + 0.45 * Math.sin(t * 1.6 + m.phase)
      const x = m.x * w + Math.sin(t * 0.5 + m.phase) * 18
      const fade = thinking.current * twinkle * Math.min(1, m.y * 5, (1 - m.y) * 5)
      if (fade <= 0) continue
      const size = m.r * 14
      ctx.globalAlpha = fade
      ctx.drawImage(sprite, x - size / 2, m.y * h - size / 2, size, size)
    }
  })

  return <canvas ref={ref} className="absolute inset-0 size-full" aria-hidden />
}
