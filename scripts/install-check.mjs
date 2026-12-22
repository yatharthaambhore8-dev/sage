// Installs the real installer into a temporary folder, tests the installed app, and removes it again.
// Run `npm run dist` first. The voice is set up from scratch in a temporary folder, with the model
// files linked from the normal place, so nothing big is downloaded again.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { check, finish, OUT, until, wait, watch } from './harness.mjs'

// Windows keeps one Sage per user, so the installer would replace and then remove the real one.
const installed = spawnSync('reg', [
  'query',
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  '/s',
  '/f',
  'Sage.exe'
])
if (installed.status === 0) {
  console.log('Sage is installed on this PC. Uninstall it first, or run this on another PC.')
  process.exit(1)
}

const root = mkdtempSync(join(tmpdir(), 'sage-install-'))
const target = join(root, 'app')
const setup = resolve(
  'dist',
  readdirSync('dist').find((f) => /^Sage-Setup-.*\.exe$/.test(f))
)
const exe = join(target, 'Sage.exe')

execFileSync(setup, ['/S', `/D=${target}`], { windowsVerbatimArguments: true })
check(
  'installs',
  await until(() => existsSync(exe) && existsSync(join(target, 'Uninstall Sage.exe')), 60_000)
)

// A clean PC: no voice engine yet, only the model files.
const local = join(root, 'local')
const real = process.env.LOCALAPPDATA
mkdirSync(join(local, 'Sage', 'voice'), { recursive: true })
execFileSync('cmd', [
  '/c',
  'mklink',
  '/J',
  join(local, 'Sage', 'voice', 'models'),
  join(real, 'Sage', 'voice', 'models')
])

const port = 9388
const profile = join(root, 'profile')
const launch = () =>
  spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`], {
    env: { ...process.env, LOCALAPPDATA: local, UV_CACHE_DIR: join(real, 'uv', 'cache') }
  })
const app = launch()
const started = Date.now()
const browser = await until(
  () => chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null),
  30_000
)
const page = await until(() => browser.contexts()[0].pages()[0])
const problems = watch(page)
await page.waitForSelector('.character-media')
check('the installed app starts', true, `${((Date.now() - started) / 1000).toFixed(1)} s`)
const ask = (name, input) => page.evaluate(([n, i]) => window.sage.call(n, i), [name, input])
const snapshot = () => ask('app:snapshot')
check('voice shows as not installed', (await snapshot()).voice.state === 'not-installed')

const t = Date.now()
void ask('voice:install').catch(() => undefined)
await wait(9000)
await page.getByRole('button', { name: 'Open settings' }).click()
await page.getByText('Installing', { exact: true }).last().waitFor()
await wait(400)
await page.screenshot({ path: `${OUT}/installing.png` })
await page.getByRole('button', { name: 'Pause' }).click()
check(
  'the install can be paused',
  await until(async () => (await snapshot()).voice.state === 'not-installed', 10_000)
)
await page.getByRole('button', { name: 'Install voice' }).click()
const ended = await until(async () => {
  const { state, detail } = (await snapshot()).voice
  return ['ready', 'error'].includes(state) || (state === 'not-installed' && detail)
    ? { state, detail }
    : null
}, 500_000)
check(
  'the voice engine installs with the bundled tool and asks for a clip',
  ended?.state === 'error' && /clip/.test(ended.detail),
  `${JSON.stringify(ended)} ${((Date.now() - t) / 1000).toFixed(0)} s`
)

// ---- Tray, start with Windows, second launch ----
await ask('settings:update', { minimizeToTray: true, startWithWindows: true })
const runKey = () => {
  try {
    return execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'],
      { encoding: 'utf8' }
    )
  } catch {
    return ''
  }
}
check('start with Windows is registered', runKey().includes(exe))
await ask('settings:update', { startWithWindows: false })
check('and can be turned off', !runKey().includes(exe))
await ask('window:close')
await wait(800)
// A hidden window stops drawing.
const visible = () =>
  page.evaluate(
    () =>
      new Promise((done) => {
        let frames = 0
        const count = () => (frames++, requestAnimationFrame(count))
        count()
        setTimeout(() => done(frames > 10 ? 'visible' : 'hidden'), 1000)
      })
  )
check(
  'closing hides it in the tray',
  app.exitCode === null && (await visible()) === 'hidden',
  await visible()
)
const again = launch()
await until(() => again.exitCode !== null, 10_000)
await wait(600)
check('starting it again shows the same window', (await visible()) === 'visible')
await ask('settings:update', { minimizeToTray: false })
check('no console errors or warnings', problems.length === 0, problems.join(' | '))

await ask('window:close').catch(() => undefined)
await until(() => app.exitCode !== null, 10_000)
await wait(1500)
const left = execFileSync(
  'powershell',
  [
    '-NoProfile',
    '-Command',
    `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${root.split('\\').at(-1)}*' } | ForEach-Object { $_.Name }`
  ],
  { encoding: 'utf8' }
).trim()
check('closing ends every process', app.exitCode !== null && !left, left)

execFileSync(join(target, 'Uninstall Sage.exe'), ['/S'])
check('uninstalls', await until(() => !existsSync(exe), 30_000))
// Remove only the link. Cleaning the temp folder must never reach the real model files.
rmdirSync(join(local, 'Sage', 'voice', 'models'))
console.log(`  test folder left behind: ${root}`)
finish()
