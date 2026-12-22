import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { SageApi } from '../shared/ipc'

// Plain strings, so the preload does not pull in the validation library.
const EVENT_CHANNEL = 'sage:event'
const MAXIMIZED_CHANNEL = 'window:maximized-changed'

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T): void => listener(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: SageApi = {
  // One channel. The main process checks the name and the input against its list of commands.
  call: (name, ...args) => ipcRenderer.invoke('sage:call', name, args[0]),
  onEvent: (listener) => subscribe(EVENT_CHANNEL, listener),
  onMaximizedChanged: (listener) => subscribe(MAXIMIZED_CHANNEL, listener)
}

contextBridge.exposeInMainWorld('sage', api)
