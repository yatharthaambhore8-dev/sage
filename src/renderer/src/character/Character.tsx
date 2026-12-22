import { AnimatePresence, motion, useIsPresent } from 'framer-motion'
import { useEffect, useRef, type RefObject } from 'react'
import { ease, useFrame } from '../audio/frame'
import { useStillness } from '../lib/useStillness'
import type { SageState } from '../state/store'
import { Atmosphere } from './Atmosphere'
import { drawLightMap } from './lightMap'
import { mediaFor, type CharacterMedia } from './media'

/** Seconds for one full breath. */
const BREATH: Record<SageState, number> = {
  idle: 6.5,
  listening: 5,
  thinking: 7.5,
  speaking: 4.2,
  error: 6.5
}
/** How bright the painting's lights are when quiet, and how much sound adds. */
const GLOW: Record<SageState, { rest: number; sound: number }> = {
  idle: { rest: 0.28, sound: 0 },
  listening: { rest: 0.34, sound: 0.66 },
  thinking: { rest: 0.42, sound: 0 },
  speaking: { rest: 0.38, sound: 0.62 },
  error: { rest: 0.05, sound: 0 }
}

/** The light map belongs to the media it was made from, so both crossfade together. */
function Media({ media, glow }: { media: CharacterMedia; glow: RefObject<number> }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const leaving = !useIsPresent()

  useEffect(() => {
    const img = image.current
    if (!img) return
    let cancelled = false
    void img.decode().then(() => {
      if (!cancelled && canvas.current) drawLightMap(img, canvas.current)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useFrame(() => {
    if (canvas.current) canvas.current.style.opacity = glow.current.toFixed(3)
  })

  return (
    <motion.div
      className="absolute inset-0"
      // The new picture fades in on top while the old one stays solid below, so there is no dark dip.
      style={{ zIndex: leaving ? 0 : 1 }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { delay: 0.8, duration: 0.1 } }}
      transition={{ duration: 0.8, ease: 'easeInOut' }}
    >
      {media.kind === 'video' ? (
        <video src={media.src} className="character-media" autoPlay loop muted playsInline />
      ) : (
        <>
          <img ref={image} src={media.src} alt="" draggable={false} className="character-media" />
          <canvas ref={canvas} className="absolute inset-0 size-full mix-blend-screen" />
        </>
      )}
    </motion.div>
  )
}

export function Character({ state }: { state: SageState }) {
  const still = useStillness()
  const figure = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const glow = useRef(0)
  const level = useRef(0)
  const motionState = useRef({ phase: 0, x: 0, y: 0, targetX: 0, targetY: 0 })
  const media = mediaFor(state)

  useEffect(() => {
    if (still) return
    const onMove = (event: PointerEvent): void => {
      const box = stage.current?.getBoundingClientRect()
      if (!box) return
      const m = motionState.current
      m.targetX = Math.max(-1, Math.min(1, (event.clientX - box.x) / (box.width / 2) - 1))
      m.targetY = Math.max(-1, Math.min(1, (event.clientY - box.y) / (box.height / 2) - 1))
    }
    const onLeave = (): void => {
      motionState.current.targetX = 0
      motionState.current.targetY = 0
    }
    window.addEventListener('pointermove', onMove)
    document.documentElement.addEventListener('pointerleave', onLeave)
    return () => {
      window.removeEventListener('pointermove', onMove)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      onLeave()
    }
  }, [still])

  useFrame((frame) => {
    const m = motionState.current
    // Rise fast, fall slowly: that is how light following a voice feels natural.
    level.current = ease(level.current, frame.level, frame.level > level.current ? 18 : 5, frame.dt)

    m.phase += (frame.dt / BREATH[state]) * Math.PI * 2
    const breath = still ? 0 : (1 - Math.cos(m.phase)) / 2
    const { rest, sound } = GLOW[state]
    glow.current = ease(glow.current, rest + breath * 0.1 + sound * level.current, 10, frame.dt)

    m.x = ease(m.x, m.targetX, 3, frame.dt)
    m.y = ease(m.y, m.targetY, 3, frame.dt)
    if (figure.current) {
      figure.current.style.transform = still
        ? 'none'
        : `translate3d(${(-m.x * 7).toFixed(2)}px, ${(-m.y * 3).toFixed(2)}px, 0) scale(${(1 + breath * 0.009).toFixed(5)})`
    }
  })

  return (
    <div
      ref={stage}
      className="character-stage absolute inset-0"
      role="img"
      aria-label="Sage, a calm woman with a long black ponytail and a white and teal robe"
    >
      <div className="character-frame">
        <div ref={figure} className="character-figure">
          <AnimatePresence initial={false}>
            <Media key={media.src} media={media} glow={glow} />
          </AnimatePresence>
        </div>
      </div>
      <Atmosphere state={state} still={still} />
      <AnimatePresence>
        {state === 'error' && (
          <motion.div
            className="error-tint absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 0.75, 0] }}
            exit={{ opacity: 0, transition: { duration: 0.3 } }}
            transition={{ duration: 2.4, times: [0, 0.15, 0.5, 1] }}
          />
        )}
      </AnimatePresence>
      <div className="character-floor absolute inset-x-0 bottom-0 h-2/5" />
    </div>
  )
}
