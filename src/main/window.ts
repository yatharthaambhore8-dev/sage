import { join } from 'node:path'
import { BrowserWindow, screen } from 'electron'
import { MAXIMIZED_CHANNEL } from '../shared/ipc'
import { APP_URL } from './security'

const DEFAULT_SIZE = { width: 1440, height: 810 }
const MIN_SIZE = { width: 1100, height: 680 }

export function createWindow(hidden: boolean): BrowserWindow {
  // With high display scaling the usable screen can be smaller than our sizes.
  const area = screen.getPrimaryDisplay().workAreaSize

  const win = new BrowserWindow({
    width: Math.min(DEFAULT_SIZE.width, area.width),
    height: Math.min(DEFAULT_SIZE.height, area.height),
    minWidth: Math.min(MIN_SIZE.width, area.width),
    minHeight: Math.min(MIN_SIZE.height, area.height),
    title: 'Sage',
    frame: false,
    show: false,
    backgroundColor: '#050B0E',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      // Sage also speaks when she was called with the global hotkey or for a reminder.
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: false
    }
  })

  if (!hidden) win.once('ready-to-show', () => win.show())

  const sendMaximized = (): void => win.webContents.send(MAXIMIZED_CHANNEL, win.isMaximized())
  win.on('maximize', sendMaximized)
  win.on('unmaximize', sendMaximized)

  void win.loadURL(APP_URL)
  return win
}
