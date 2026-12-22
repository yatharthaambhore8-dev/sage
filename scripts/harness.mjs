// Shared parts of the test scripts. Every run uses its own empty profile, never your real chats.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'
import { _electron } from 'playwright-core'

export const OUT = 'test-output'
mkdirSync(OUT, { recursive: true })

const results = []
export const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? `  (${extra})` : ''}`)
}
export function finish() {
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`)
  for (const f of failed) console.log(`  failed: ${f.name}`)
  process.exit(failed.length ? 1 : 0)
}
export const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(test, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    const value = await test()
    if (value) return value
  }
  return null
}

export function watch(page) {
  const problems = []
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text())
  })
  page.on('pageerror', (e) => problems.push(String(e)))
  return problems
}

export async function open({ env = {}, args = [], profile, exe } = {}) {
  const dir = profile ?? mkdtempSync(join(tmpdir(), 'sage-test-'))
  const app = await _electron.launch({
    executablePath: exe ?? electronPath,
    args: [...(exe ? [] : ['.']), `--user-data-dir=${dir}`, ...args],
    env: { ...process.env, ...env }
  })
  const page = await app.firstWindow()
  const problems = watch(page)
  await page.reload()
  await page.waitForSelector('.character-media')
  await page.evaluate(() => document.fonts.ready)
  await wait(900)
  return { app, page, problems, profile: dir }
}
