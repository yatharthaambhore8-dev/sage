import { BrowserWindow } from 'electron'
import { EVENT_CHANNEL } from '../shared/ipc'
import type { SageEvent } from '../shared/types'

/** Sends an event to the interface. */
export function emit(event: SageEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(EVENT_CHANNEL, event)
  }
}
