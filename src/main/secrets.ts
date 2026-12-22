import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import { FriendlyError } from './errors'

// Encrypted by Windows for this user account. The key never leaves the main process.
const file = (): string => join(app.getPath('userData'), 'gemini-key.bin')

export const hasApiKey = (): boolean => existsSync(file())

export function readApiKey(): string | null {
  if (!hasApiKey()) return null
  try {
    return safeStorage.decryptString(readFileSync(file()))
  } catch {
    return null
  }
}

/** An empty key removes the saved one. */
export function saveApiKey(key: string): void {
  if (!key) return rmSync(file(), { force: true })
  if (!safeStorage.isEncryptionAvailable()) {
    throw new FriendlyError(
      "The key can't be saved safely",
      'Windows encryption is not available for this account, so Sage did not save it.'
    )
  }
  writeFileSync(file(), safeStorage.encryptString(key))
}
