import { useSyncExternalStore } from 'react'

const query = window.matchMedia('(prefers-reduced-motion: reduce)')

const subscribe = (onChange: () => void): (() => void) => {
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/**
 * True when Windows "Animation effects" is off. Updates while the app is running, which
 * Framer Motion's own hook did not do in our test.
 */
export function useStillness(): boolean {
  return useSyncExternalStore(subscribe, () => query.matches)
}
