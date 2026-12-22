import { DEFAULT_SETTINGS } from '../shared/defaults'
import { settingsPatch } from '../shared/ipc'
import type { Settings } from '../shared/types'
import { storedSettings } from './db'

let current: Settings = { ...DEFAULT_SETTINGS }

export function loadSettings(): Settings {
  for (const [key, value] of Object.entries(storedSettings.read())) {
    const parsed = settingsPatch.safeParse({ [key]: value })
    if (parsed.success) current = { ...current, ...parsed.data } as Settings
  }
  return current
}

export const getSettings = (): Readonly<Settings> => current

export function updateSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch }
  for (const [key, value] of Object.entries(patch)) storedSettings.write(key, value)
}
