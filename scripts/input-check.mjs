// Tests typing, keys, clicks and window control on a small test window made for it.
// It takes the mouse and keyboard for a few seconds, so leave the PC alone meanwhile.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, finish, open, until, wait } from './harness.mjs'
import { say, startMock, tool } from './mock-gemini.mjs'

const log = join(mkdtempSync(join(tmpdir(), 'sage-target-')), 'log.json')
const target = spawn('powershell.exe', [
  '-NoProfile',
  '-ExecutionPolicy',
  'Bypass',
  '-STA',
  '-File',
  'scripts/target-window.ps1',
  '-Log',
  log
])
const read = () => (existsSync(log) ? JSON.parse(readFileSync(log, 'utf8')) : null)
await until(read)
const NAME = 'Sage Test Target'

// The test names a tool, and the model calls exactly that.
let next = null
const mock = await startMock(async (r) => (r.results.length ? say('ok') : next))
const { app, page } = await open({ env: { GOOGLE_GEMINI_BASE_URL: mock.url } })
await page.evaluate(() => window.sage.call('settings:set-key', { key: 'test-key' }))
await page.evaluate(() => window.sage.call('settings:update', { speak: false }))

async function run(name, args, allow = true) {
  next = tool(name, args)
  const before = mock.seen.length
  await page.evaluate(() => window.sage.call('chat:send', { text: 'go' }))
  let asked = false
  const result = await until(async () => {
    const dialog = page.getByRole('dialog')
    if (!asked && (await dialog.count())) {
      asked = true
      await wait(800)
      await dialog
        .getByRole('button')
        .nth(allow ? 1 : 0)
        .click()
    }
    return mock.seen.slice(before).findLast((s) => s.results.length)?.results[0]
  }, 30_000)
  return { ...result, asked }
}

let r = await run('focus_window', { name: NAME })
check('focus_window', !r.error, JSON.stringify(r.data))
const text = 'Hello नमस्ते 123 ₹'
r = await run('type_text', { window: NAME, text })
check(
  'type_text types Hindi and English',
  read().text === text,
  `${JSON.stringify(r)} ${read().text}`
)
check('typing into a command program asks first', r.asked)
r = await run('type_text', { window: NAME, text: 'no' }, false)
check('"no" types nothing', read().text === text && r.error)
r = await run('press_keys', { window: NAME, keys: 'shift+home' })
r = await run('press_keys', { window: NAME, keys: 'backspace' })
check('press_keys works, also with shift', read().text === '', JSON.stringify([r, read()]))
await run('press_keys', { window: NAME, keys: 'f8' })
r = await run('type_text', { window: NAME, text: 'secret' })
check(
  'typing into a password box is refused',
  r.error && read().password === '',
  JSON.stringify(r.data)
)
r = await run('press_keys', { window: NAME, keys: 'win+r' })
check('Windows key shortcuts are refused', r.error)
r = await run('click_screen', { x: 500, y: 500, what: 'the button', button: 'left', double: false })
check('a click without looking at the screen first is refused', r.error, JSON.stringify(r.data))

// A click needs a fresh picture in the same turn, so this model answers in two steps.
mock.close()

const m2 = await startMock(async (q) =>
  q.results.length === 0
    ? tool('look_at_screen')
    : q.results.length === 1
      ? tool('click_screen', {
          x: 500,
          y: 500,
          what: 'the test button',
          button: 'left',
          double: false
        })
      : say('ok')
)
await app.close()
const second = await open({ env: { GOOGLE_GEMINI_BASE_URL: m2.url } })
await second.page.evaluate(() => window.sage.call('settings:set-key', { key: 'test-key' }))
await second.page.evaluate(() => window.sage.call('settings:update', { speak: false }))
await second.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
await second.page.evaluate(() => window.sage.call('chat:send', { text: 'click' }))
const dialog = second.page.getByRole('dialog')
await dialog.waitFor()
console.log('  click popup:', (await dialog.innerText()).replace(/\s+/g, ' '))
await wait(800)
await dialog.getByRole('button').nth(1).click()
const result = await until(
  () => m2.seen.findLast((s) => s.results.length === 2)?.results[1],
  20_000
)
await wait(300)
check(
  'click_screen clicks the button in the test window',
  read().clicks === 1,
  JSON.stringify(result)
)
await second.app.close()
m2.close()
target.kill()
finish()
