import type { SageState } from '../state/store'

/**
 * Finds every sage-<state> file in assets/character when the app is built.
 * Add sage-listening.webp, sage-speaking.webm and so on, and they are used automatically.
 */
const files = import.meta.glob<string>(
  '../../../../assets/character/sage-*.{webp,png,jpg,webm,mp4}',
  { eager: true, query: '?url', import: 'default' }
)

export interface CharacterMedia {
  src: string
  kind: 'image' | 'video'
}

const byState = new Map<string, CharacterMedia>()
for (const [path, src] of Object.entries(files)) {
  const match = /sage-([a-z]+)\.(\w+)$/.exec(path)
  if (match) byState.set(match[1]!, { src, kind: /webm|mp4/.test(match[2]!) ? 'video' : 'image' })
}

const idle = byState.get('idle')
if (!idle) throw new Error('assets/character/sage-idle.webp is missing')

export function mediaFor(state: SageState): CharacterMedia {
  return byState.get(state) ?? idle!
}
