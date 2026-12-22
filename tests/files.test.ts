// Works only inside its own temporary folder. The stand-in Recycle Bin records and deletes nothing.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'

const state = vi.hoisted(() => ({
  home: '',
  allow: false,
  asked: [] as { title: string; details: { name: string; value: string }[] }[],
  binned: [] as string[]
}))

vi.mock('electron', () => ({
  app: { getPath: (name: string) => `${state.home}\\${name}` },
  shell: {
    trashItem: async (path: string) => void state.binned.push(path),
    openPath: async () => ''
  },
  BrowserWindow: {}
}))
vi.mock('../src/main/bus', () => ({ emit: () => undefined }))
vi.mock('../src/main/db', () => ({ activityLog: { save: () => undefined } }))
vi.mock('../src/main/tools/approvals', () => ({
  askApproval: async (request: (typeof state.asked)[number]) => {
    state.asked.push(request)
    return state.allow
  }
}))

const home = mkdtempSync(join(tmpdir(), 'sage-files-'))
state.home = home
for (const f of ['downloads', 'documents', 'protected']) mkdirSync(join(home, f))
// The temp folder lies inside LOCALAPPDATA, which is protected. Use a test folder for that role.
vi.stubEnv('LOCALAPPDATA', join(home, 'protected'))
vi.stubEnv('APPDATA', join(home, 'protected'))

const { registerFileTools, resolvePath } = await import('../src/main/tools/files')
const { runTool } = await import('../src/main/tools/registry')
registerFileTools()
const run = (name: string, args: Record<string, unknown>) =>
  runTool({ id: '1', name, args }, new AbortController().signal)
const file = (name: string, text = 'x'): string => {
  const path = join(home, 'downloads', name)
  writeFileSync(path, text)
  return path
}

beforeEach(() => {
  state.allow = false
  state.asked = []
  state.binned = []
})

test('unclear and network paths are refused', () => {
  for (const bad of ['\\\\server\\share\\x', 'C:\\a.txt:hidden', 'relative.txt', 'a\0b']) {
    expect(() => resolvePath(bad), bad).toThrow()
  }
  expect(resolvePath('downloads/a.txt')).toBe(join(home, 'downloads', 'a.txt'))
})

test('delete asks, obeys no, and uses the Recycle Bin', async () => {
  const path = file('a.txt')
  expect((await run('delete_path', { path })).ok).toBe(false)
  expect(state.binned).toEqual([])
  expect(JSON.stringify(state.asked[0]!.details)).toContain('a.txt')
  state.allow = true
  const { ok } = await run('delete_path', { path })
  expect(state.binned).toEqual([path])
  // This stand-in leaves the file where it is, and Sage must notice instead of claiming success.
  expect(ok).toBe(false)
})

test('creating over an existing file asks first', async () => {
  const old = file('old.txt', 'old')
  expect((await run('create_text_file', { path: old, content: 'new' })).ok).toBe(false)
  expect(state.asked).toHaveLength(1)
  expect(readFileSync(old, 'utf8')).toBe('old')
})

test('protected folders are never written to', async () => {
  state.allow = true
  const path = join(home, 'protected', 'x.txt')
  expect((await run('create_text_file', { path, content: 'x' })).ok).toBe(false)
  expect(existsSync(path)).toBe(false)
})

test('opening a program file asks first', async () => {
  expect((await run('open_path', { path: file('setup.exe') })).ok).toBe(false)
  expect(state.asked).toHaveLength(1)
})

test('search finds by name and type', async () => {
  file('Bijli bill.pdf')
  file('photo.jpg')
  const { json } = await run('search_files', { folder: 'downloads', extensions: ['pdf'] })
  expect(JSON.stringify(json)).toContain('Bijli bill.pdf')
  expect(JSON.stringify(json)).not.toContain('photo.jpg')
})
