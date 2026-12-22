// Opens the real app, checks layout and behaviour, and saves screenshots in test-output/.
// Uses Chromium's fake microphone, never the real one. Run `npm run build` first.
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { check, finish, open, OUT, wait, watch } from './harness.mjs'

const resize = async (app, page, w, h) => {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.unmaximize()
      win.setSize(w, h)
    },
    [w, h]
  )
  await wait(700)
}

/** Measures overlap, clipped text, picture shape and whether face and hair are inside the stage. */
const measure = (page) =>
  page.evaluate(() => {
    const box = (s) => document.querySelector(s)?.getBoundingClientRect()
    const stage = box('section[aria-label="Sage"]')
    const pic = box('.character-media')
    const parts = [
      'nav',
      'aside:not([aria-label="Command Center"])',
      'main',
      'aside[aria-label="Command Center"]',
      'header'
    ]
      .map((s) => [s, box(s)])
      .filter(([, b]) => b)
    const overlaps = []
    parts.forEach(([a, x], i) =>
      parts.slice(i + 1).forEach(([b, y]) => {
        if (
          x.left < y.right - 1 &&
          y.left < x.right - 1 &&
          x.top < y.bottom - 1 &&
          y.top < x.bottom - 1
        )
          overlaps.push(`${a} / ${b}`)
      })
    )
    const cc = document.querySelector('aside[aria-label="Command Center"]')
    const clipped = [
      ...document.querySelectorAll(
        'aside input, aside p, aside dd, aside dt, aside h2, aside h3, main p'
      )
    ]
      .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline')
      .map((e) => e.textContent)
    const inside = (x0, y0, x1, y1) =>
      pic.left + pic.width * x0 >= stage.left - 1 &&
      pic.left + pic.width * x1 <= stage.right + 1 &&
      pic.top + pic.height * y0 >= stage.top - 1 &&
      pic.top + pic.height * y1 <= stage.bottom + 1
    return {
      size: `${innerWidth}x${innerHeight}`,
      overlaps,
      clipped,
      ccOverflow: cc.scrollHeight - cc.clientHeight,
      ratio: pic.width / pic.height,
      picture: `${Math.round(pic.width)}x${Math.round(pic.height)} @${devicePixelRatio}`,
      face: inside(0.46, 0.1, 0.65, 0.27),
      hair: inside(0.04, 0, 0.6, 0.78)
    }
  })

// ---- Built app ----
{
  const { app, page, problems } = await open({
    args: ['--use-fake-device-for-media-stream']
  })
  console.log('\nBuilt app')
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
    return [p.contextIsolation, p.nodeIntegration, p.sandbox]
  })
  check('contextIsolation on, nodeIntegration off, sandbox on', String(prefs) === 'true,false,true')
  check(
    'no Node access in the page',
    await page.evaluate(() => typeof require === 'undefined' && typeof process === 'undefined')
  )
  const csp = await page.evaluate(async () =>
    (await fetch(location.href)).headers.get('content-security-policy')
  )
  check('strict CSP is active', !!csp && !csp.includes('unsafe'))
  const outside = await page.evaluate(async () => {
    const codes = []
    for (const p of ['/..%2Fmain%2Findex.js', '/%2e%2e%5cmain%5cindex.js'])
      codes.push(
        await fetch(`app://sage${p}`).then(
          (r) => r.status,
          () => 404
        )
      )
    return codes
  })
  check(
    'files outside the interface are blocked',
    outside.every((c) => c === 404),
    String(outside)
  )
  // Those two requests log a 404 each. Forget exactly those, keep anything else.
  for (let i = 0; i < 2; i++) {
    const at = problems.findIndex((p) => p.includes('404'))
    if (at >= 0) problems.splice(at, 1)
  }
  check(
    'state preview is not in the built app',
    (await page.getByText('Dev preview').count()) === 0
  )
  console.log(
    '  reduced motion setting on this PC:',
    await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  )

  for (const [w, h] of [
    [1440, 810],
    [1100, 680],
    [1100, 810],
    [1500, 680]
  ]) {
    await resize(app, page, w, h)
    const m = await measure(page)
    check(`${m.size}: no overlapping panels`, m.overlaps.length === 0, m.overlaps.join(', '))
    check(
      `${m.size}: nothing clipped`,
      m.clipped.length === 0 && m.ccOverflow <= 0,
      [...m.clipped, m.ccOverflow].join(' | ')
    )
    check(
      `${m.size}: picture not stretched, face and ponytail in view`,
      Math.abs(m.ratio - 1120 / 1405) < 0.004 && m.face && m.hair,
      m.picture
    )
    await page.screenshot({ path: `${OUT}/built-${w}x${h}.png` })
    for (const view of ['Memory', 'Tools', 'Open settings', 'Chat']) {
      await page.getByRole('navigation').getByRole('button', { name: view, exact: true }).click()
      await wait(450)
      const v = await measure(page)
      check(
        `  ${view}: clean, face in view`,
        !v.overlaps.length && !v.clipped.length && v.face,
        [...v.overlaps, ...v.clipped, v.picture].join(' | ')
      )
      if (view !== 'Chat')
        await page.screenshot({ path: `${OUT}/${view.replace(' ', '-')}-${w}x${h}.png` })
    }
  }

  await resize(app, page, 1440, 810)
  await page.getByRole('button', { name: 'Turn on microphone' }).click()
  await page.getByText('Listening', { exact: true }).waitFor()
  let peak = 0
  for (let i = 0; i < 40; i++) {
    peak = Math.max(
      peak,
      await page.evaluate(() =>
        Number(document.querySelector('.mic-button').style.getPropertyValue('--level'))
      )
    )
    await wait(50)
  }
  check('mic turns on and the level moves', peak > 0.1, `peak ${peak}`)
  await page.getByRole('button', { name: 'EMERGENCY STOP' }).click()
  await page.getByText('Everything stopped').waitFor()
  check(
    'Emergency Stop turns the mic off',
    await page.getByRole('button', { name: 'Turn on microphone' }).isVisible()
  )

  for (const [error, title] of [
    ['NotFoundError', 'No microphone found'],
    ['NotAllowedError', 'Windows is blocking the microphone']
  ]) {
    await page.evaluate((name) => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', name))
    }, error)
    await page.getByRole('button', { name: 'Turn on microphone' }).click()
    await page.getByText(title).waitFor()
    check(`friendly message: ${title}`, await page.getByText('Something went wrong').isVisible())
    const hidesFace = await page.evaluate(() => {
      const pic = document.querySelector('.character-media').getBoundingClientRect()
      return (
        document.querySelector('[role=alert]').getBoundingClientRect().top <
        pic.top + pic.height * 0.3
      )
    })
    check('  message does not cover her face', !hidesFace)
    await wait(2800)
    check('  error state is brief', await page.getByText('Resting').isVisible())
    await page.screenshot({ path: `${OUT}/built-error.png` })
    await page.getByRole('button', { name: 'Dismiss' }).click()
  }

  await page.getByRole('button', { name: 'Hide', exact: true }).click()
  await wait(600)
  check('history panel collapses', (await page.getByText('Conversation history').count()) === 0)
  const m = await measure(page)
  check('collapsed layout is clean', !m.overlaps.length && m.face && m.hair)
  await page.screenshot({ path: `${OUT}/built-collapsed.png` })
  await page.getByRole('button', { name: 'Chat', exact: true }).click()

  const isMax = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())
  await page.getByRole('button', { name: 'Maximize' }).click()
  await wait(700)
  check('maximize works', await isMax())
  const big = await measure(page)
  check(
    `${big.size}: maximized layout is clean`,
    !big.overlaps.length && !big.clipped.length && big.face && big.hair,
    big.picture
  )
  await page.screenshot({ path: `${OUT}/built-maximized.png` })
  await page.getByRole('button', { name: 'Restore' }).click()
  await wait(500)
  check('restore works', !(await isMax()))
  await page.getByRole('button', { name: 'Minimize' }).click()
  await wait(500)
  check(
    'minimize works',
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())
  )
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore())

  check('no console errors or warnings', problems.length === 0, problems.join(' | '))
  const closed = app.waitForEvent('close')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await closed
  check('close works', true)
}

// ---- Development mode, every character state ----
{
  console.log('\nDevelopment mode')
  const port = '9377'
  const profile = mkdtempSync(join(tmpdir(), 'sage-test-'))
  const dev = spawn(
    process.execPath,
    [
      'node_modules/electron-vite/bin/electron-vite.js',
      'dev',
      '--remoteDebuggingPort',
      port,
      '--',
      `--user-data-dir=${profile}`
    ],
    { stdio: 'ignore' }
  )
  try {
    let browser
    for (let i = 0; i < 60 && !browser; i++) {
      await wait(500)
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined)
    }
    if (!browser) throw new Error('npm run dev did not open the app')
    const page = browser.contexts()[0].pages()[0]
    const problems = watch(page)
    await page.reload()
    await page.getByText('Dev preview').waitFor()
    const voice = await page.evaluate(
      (root) => fetch(`/@fs/${root}/assets/voice/.gitkeep`).then((r) => r.status),
      process.cwd().replaceAll('\\', '/')
    )
    check(
      'dev server does not expose the voice folder',
      voice === 403 || voice === 404,
      String(voice)
    )
    for (const state of ['Idle', 'Listening', 'Thinking', 'Speaking', 'Error']) {
      await page.getByRole('button', { name: state, exact: true }).click()
      await wait(state === 'Error' ? 500 : 2600)
      await page.screenshot({ path: `${OUT}/state-${state.toLowerCase()}.png` })
    }
    await page.getByRole('button', { name: 'Speaking', exact: true }).click()
    await wait(1200)
    const glow = { min: 1, max: 0 }
    for (const end = Date.now() + 5000; Date.now() < end; await wait(25)) {
      const now = await page.evaluate(() =>
        Number(document.querySelector('.character-figure canvas').style.opacity)
      )
      glow.min = Math.min(glow.min, now)
      if (now > glow.max + 0.03) await page.screenshot({ path: `${OUT}/state-speaking-loud.png` })
      glow.max = Math.max(glow.max, now)
    }
    check('glow pulses with sound', glow.max - glow.min > 0.2, `${glow.min} to ${glow.max}`)

    // The voice folder request above is meant to be refused.
    const refused = problems.findIndex((p) => /403|404/.test(p))
    if (refused >= 0) problems.splice(refused, 1)
    check('dev console is clean', problems.length === 0, problems.join(' | '))

    await page.getByRole('button', { name: 'Idle', exact: true }).click()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await wait(400)
    const still = await page.evaluate(
      () => document.querySelector('.character-figure').style.transform
    )
    check('reduced motion stops breathing and parallax', still === 'none', still)
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await wait(1500)
  } finally {
    dev.kill()
  }
}

finish()
