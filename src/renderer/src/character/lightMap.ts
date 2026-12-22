const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Picks out the teal lights already painted in the artwork (ring, earrings, jade orb) and draws
 * them, blurred, into `target`. Brightening this layer makes the painting's own lights glow, so
 * nothing new is drawn over the character and the image file is never changed.
 */
export function drawLightMap(image: HTMLImageElement, target: HTMLCanvasElement): void {
  const w = 560
  const h = Math.round((w * image.naturalHeight) / image.naturalWidth)
  const lights = new OffscreenCanvas(w, h)
  const ctx = lights.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(image, 0, 0, w, h)
  const pixels = ctx.getImageData(0, 0, w, h)
  const d = pixels.data
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i]!
    const g = d[i + 1]!
    const b = d[i + 2]!
    const teal = smoothstep(40, 100, Math.min(g, b) - r)
    const bright = smoothstep(170, 235, Math.max(g, b))
    d[i + 3] = 255 * teal * bright
  }
  ctx.putImageData(pixels, 0, 0)

  target.width = w
  target.height = h
  const out = target.getContext('2d')!
  out.globalCompositeOperation = 'lighter'
  for (const [blur, alpha] of [
    [2, 0.7],
    [10, 1],
    [30, 1]
  ] as const) {
    out.filter = `blur(${blur}px)`
    out.globalAlpha = alpha
    out.drawImage(lights, 0, 0)
  }
}
