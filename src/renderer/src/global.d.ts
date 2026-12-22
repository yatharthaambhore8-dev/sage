import type { SageApi } from '../../shared/ipc'

declare global {
  interface Window {
    sage: SageApi
  }
}
