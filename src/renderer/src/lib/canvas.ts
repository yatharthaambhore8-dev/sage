import { useEffect, useRef, type RefObject } from 'react'

/** Tracks an element's size without re-rendering. */
export function useElementSize(
  ref: RefObject<HTMLElement | null>
): RefObject<{ width: number; height: number }> {
  const size = useRef({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) size.current = { width: entry.contentRect.width, height: entry.contentRect.height }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return size
}

/** Clears the canvas and matches it to the screen's real pixels, so lines stay sharp. */
export function fitCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D {
  const ratio = Math.min(window.devicePixelRatio, 2)
  const w = Math.round(width * ratio)
  const h = Math.round(height * ratio)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.globalAlpha = 1
  ctx.clearRect(0, 0, width, height)
  return ctx
}
