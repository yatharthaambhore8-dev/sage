import { join } from 'node:path'
import { app, BrowserWindow, globalShortcut, Menu, nativeImage, Tray } from 'electron'
import { assistant } from './assistant'
import { emit } from './bus'
import { closeDatabase, openDatabase } from './db'
import { registerIpc } from './ipc'
import { lockNavigation, registerAppScheme, setupSession } from './security'
import { getSettings, loadSettings, updateSettings } from './settings'
import { registerAppTools } from './tools/apps'
import { registerFileTools } from './tools/files'
import { registerInputTools } from './tools/input'
import { registerPersonalTools, startReminders } from './tools/personal'
import { registerScreenTools, stopSharing } from './tools/screen'
import { registerSystemTools } from './tools/system'
import { windows } from './tools/windows'
import { voiceService } from './voice/chatterbox'
import { createWindow } from './window'
import type { Settings } from '../shared/types'

const HIDDEN_FLAG = '--hidden'

let tray: Tray | null = null
let quitting = false
let hotkeyProblems: string[] = []

function showWindow(): void {
  const win = BrowserWindow.getAllWindows()[0] ?? openWindow(false)
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function openWindow(hidden: boolean): BrowserWindow {
  const win = createWindow(hidden)
  win.on('close', (event) => {
    if (quitting || !getSettings().minimizeToTray) return
    event.preventDefault()
    win.hide()
  })
  return win
}

/** Cancels tools, AI answers and speech, whatever is running. */
function stopEverything(): void {
  assistant.cancel()
  // Ending the helper cuts off typing in the middle. It starts again when it is needed.
  stopSharing()
  windows.stop()
  void windows.call('cancel-power', undefined).catch(() => undefined)
  emit({ type: 'stopped' })
}

function registerHotkeys(): void {
  globalShortcut.unregisterAll()
  hotkeyProblems = []
  const { talkHotkey, stopHotkey } = getSettings()
  const add = (keys: string, action: () => void): void => {
    if (!keys) return
    try {
      if (!globalShortcut.register(keys, action)) hotkeyProblems.push(keys)
    } catch {
      hotkeyProblems.push(keys)
    }
  }
  add(stopHotkey, stopEverything)
  if (talkHotkey !== stopHotkey) add(talkHotkey, () => emit({ type: 'talk' }))
  else if (talkHotkey) hotkeyProblems.push(talkHotkey)
}

function applyTray(): void {
  if (!getSettings().minimizeToTray) {
    tray?.destroy()
    tray = null
    return
  }
  if (tray) return
  const icon = nativeImage.createFromPath(
    app.isPackaged
      ? join(process.resourcesPath, 'tray.png')
      : join(app.getAppPath(), 'resources/tray.png')
  )
  tray = new Tray(icon)
  tray.setToolTip('Sage')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Sage', click: showWindow },
      { label: 'Stop everything', click: stopEverything },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  )
  tray.on('click', showWindow)
}

function applyAutostart(): void {
  // In development this would register the bare Electron program instead of Sage.
  if (!app.isPackaged) return
  app.setLoginItemSettings({ openAtLogin: getSettings().startWithWindows, args: [HIDDEN_FLAG] })
}

function applySettings(patch: Partial<Settings>): void {
  const before = getSettings()
  updateSettings(patch)
  const after = getSettings()
  if (before.talkHotkey !== after.talkHotkey || before.stopHotkey !== after.stopHotkey) {
    registerHotkeys()
  }
  if (before.minimizeToTray !== after.minimizeToTray) applyTray()
  if (before.startWithWindows !== after.startWithWindows) applyAutostart()
  if (before.voiceEngine !== after.voiceEngine) {
    if (after.voiceEngine === 'cloned') void voiceService.start()
    else voiceService.stop()
  }
  emit({ type: 'settings', settings: { ...after }, hotkeyProblems })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  registerAppScheme()
  // Windows uses this name for notifications.
  app.setAppUserModelId('com.sage.assistant')

  app.on('web-contents-created', (_event, contents) => lockNavigation(contents))
  app.on('second-instance', showWindow)
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    voiceService.cancelInstall()
    voiceService.stop()
    windows.stop()
    closeDatabase()
  })

  void app.whenReady().then(() => {
    // The default menu is invisible in a frameless window, but its shortcuts help in development.
    if (app.isPackaged) Menu.setApplicationMenu(null)
    openDatabase()
    loadSettings()
    registerAppTools()
    registerFileTools()
    registerSystemTools()
    registerInputTools()
    registerScreenTools()
    registerPersonalTools()
    assistant.init()
    setupSession()
    registerIpc({
      stopEverything,
      applySettings,
      hotkeyProblems: () => hotkeyProblems,
      version: app.getVersion()
    })
    registerHotkeys()
    applyTray()
    openWindow(process.argv.includes(HIDDEN_FLAG) && getSettings().minimizeToTray)
    windows.start()
    void voiceService.start()
    startReminders((text) => {
      assistant.speaker.say(0, text, /[ऀ-ॿ]/.test(text) ? 'hi' : 'en')
      assistant.speaker.end(0)
    })
  })
}
