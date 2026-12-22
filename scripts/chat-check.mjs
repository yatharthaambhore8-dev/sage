// Tests chat, tools, approvals, memory, settings and Emergency Stop in the real app,
// with a stand-in for Gemini. Run `npm run build` first. Opens and closes Calculator.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { check, finish, open, OUT, until, wait } from './harness.mjs'
import { say, startMock, tool } from './mock-gemini.mjs'

const FILE = `sage-test-${Date.now()}.txt`
const full = join(homedir(), 'Downloads', FILE)
let volumeBefore = null

const done = (r) => r.results.at(-1)
const mock = await startMock(async (r) => {
  const last = done(r)
  if (last?.error) return say(`Nahi hua: ${last.data.error}`, 'यह नहीं हो पाया।')
  if (r.text.includes('limit')) return { status: 429, message: 'quota' }
  if (r.text.includes('slow')) return { ...say('lambi baat '.repeat(200)), slow: 40 }
  if (r.text.includes('volume')) {
    const level = Number(/\d+/.exec(r.text)[0])
    return last ? say(`Volume ${level}% hai.`, 'हो गया।') : tool('set_volume', { level })
  }
  if (r.text.includes('system')) return last ? say('Dekh liya.') : tool('get_system_info')
  if (r.text.includes('file banao'))
    return last
      ? say('File bana di hai.')
      : tool('create_text_file', { path: `downloads/${FILE}`, content: 'test' })
  if (r.text.includes('dhoondo'))
    return last
      ? say(`Mila: ${JSON.stringify(last.data)}`, 'मिल गया।')
      : tool('search_files', { query: FILE.slice(0, -4), folder: 'downloads' })
  if (r.text.includes('delete'))
    return last ? say('Delete kar diya.') : tool('delete_path', { path: full })
  if (r.text.includes('calculator kholo'))
    return last ? say('Calculator khul gaya.') : tool('open_app', { name: 'Calculator' })
  if (r.text.includes('calculator band'))
    return last ? say('Band kar diya.') : tool('close_window', { name: 'Calculator' })
  if (r.text.includes('screen')) return last ? say('Screen dekh li.') : tool('look_at_screen')
  if (r.text.includes('yaad'))
    return last ? say('Yaad rakhungi.') : tool('remember', { fact: 'User ko chai pasand hai' })
  if (r.text.includes('password'))
    return last ? say('x') : tool('remember', { fact: 'My password is hunter2' })
  if (r.text.includes('timer'))
    return last
      ? say('Timer laga diya.')
      : tool('set_reminder', { text: 'Chai ban gayi', in_seconds: 3 })
  if (r.text.includes('galat')) return last ? say('x') : tool('format_disk', {})
  return say('Namaste! Main Sage hoon.', 'नमस्ते! मैं सेज हूँ।')
})

const { app, page, problems, profile } = await open({
  env: { GOOGLE_GEMINI_BASE_URL: mock.url },
  args: ['--use-fake-device-for-media-stream']
})
const box = page.getByRole('textbox', { name: 'Message Sage' })
const ask = async (text) => {
  await box.fill(text)
  await box.press('Enter')
}
const reply = (text) =>
  page
    .getByRole('log')
    .getByText(text)
    .last()
    .waitFor({ timeout: 20_000 })
    .catch(async (error) => {
      await shot('stuck')
      console.log(
        'waiting for:',
        text,
        '| shown:',
        await page.getByRole('alert').allInnerTexts(),
        problems
      )
      await app.close()
      throw error
    })
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` })
const button = (name) => page.getByRole('button', { name, exact: true })

// ---- No key ----
await ask('hello')
await page.getByText('Sage needs a Gemini key').waitFor()
check('no key: friendly message, typed text is kept', (await box.inputValue()) === 'hello')
await shot('chat-no-key')
await button('Dismiss').click()

// ---- Settings ----
await page.getByRole('button', { name: 'Open settings' }).click()
await wait(500)
await page.getByLabel('API key').fill('wrong-key')
await button('Save').click()
await page
  .getByText(/key doesn't work/)
  .first()
  .waitFor()
check('a wrong key is reported', true)
await shot('settings')
await page.getByLabel('API key').fill('test-key')
await button('Save').click()
await page.getByText('The key works.').waitFor()
check('a good key passes the connection test', true)
await until(() => page.getByLabel('Model').locator('option', { hasText: 'Flash-Lite' }).count())
check(
  'the model list offers Flash-Lite and Hydrogen once each, and no voice models',
  (await page.getByLabel('Model').locator('option').allInnerTexts()).join('|') ===
    'Gemini 3.5 Flash-Lite (fastest)|Gemini 4 Hydrogen (smarter)'
)
const stored = readFileSync(join(profile, 'gemini-key.bin'))
check('the key on disk is encrypted', !stored.includes('test-key'))
const visible = await page.evaluate(async () =>
  JSON.stringify(await window.sage.call('app:snapshot'))
)
check('the page never receives the key', !visible.includes('test-key'))
for (const bad of [
  ['nope', undefined],
  ['chat:send', { text: 'x', extra: 1 }],
  ['settings:update', { model: '../x' }],
  ['__proto__', undefined]
]) {
  const refused = await page.evaluate(
    ([n, i]) =>
      window.sage.call(n, i).then(
        () => false,
        () => true
      ),
    bad
  )
  check(`bad request refused: ${bad[0]}`, refused)
}
await page.getByLabel('Model').selectOption('gemini-4-hydrogen')
await page.getByLabel('Wait before answering').selectOption('patient')
await page.getByLabel('What Sage calls you').fill('Dost')
await page.getByLabel('What Sage calls you').blur()
await page.getByRole('switch', { name: 'Speak answers' }).click()

// ---- Chat ----
await page.getByRole('button', { name: 'Chat', exact: true }).click()
await ask('Namaste')
await reply('Namaste! Main Sage hoon.')
check('chat answers and hides the tags', !(await page.getByRole('log').innerText()).includes('<'))
const { body } = mock.last()
check('history is not stored at Google', body.store === false)
check('the chosen name reaches the prompt', body.system_instruction.includes('"Dost"'))
check(
  'Gemini 4 Hydrogen is used when chosen, with a thinking level it accepts',
  body.model === 'gemini-4-hydrogen' && body.generation_config.thinking_level === 'low'
)
check(
  'the chosen wait is saved',
  (await page.evaluate(() => window.sage.call('app:snapshot'))).settings.patience === 'patient'
)
await ask('phir se')
await until(() => mock.last().text === 'phir se')
check('earlier turns are sent as context', mock.last().body.input.length >= 4)
await wait(600)
await shot('chat')

// ---- Tools ----
await ask('system info')
await reply('Dekh liya.')
check(
  'system info works',
  done(mock.last()).data,
  JSON.stringify(done(mock.last()).data).slice(0, 120)
)

const helperVolume = () =>
  page.evaluate(() => window.sage.call('app:snapshot')).then((s) => s.activity[0])
await ask('volume 40 karo')
await reply('Volume 40% hai.')
volumeBefore = done(mock.last()).data
check('volume tool works', !done(mock.last()).error, JSON.stringify(volumeBefore))
await ask('volume 100 karo')
await reply('Volume 100% hai.')
check('activity is logged', (await helperVolume()).status === 'done')

await ask('file banao')
await reply('File bana di hai.')
check('file is created', existsSync(full))
await ask('file dhoondo')
await reply('Mila:')
check('file is found', JSON.stringify(done(mock.last()).data).includes(FILE))

await ask('delete karo')
await page.getByRole('dialog').waitFor()
const details = await page.getByRole('dialog').innerText()
check(
  'delete asks first with the exact path',
  details.includes(full) && details.includes('Recycle Bin')
)
await wait(700)
await shot('approval')
check('nothing is deleted before the answer', existsSync(full))
await button("Don't allow").click()
await reply('Nahi hua')
check('"Don\'t allow" keeps the file', existsSync(full))

await ask('delete karo')
await page.getByRole('dialog').waitFor()
await page.keyboard.press('Escape')
await wait(800)
check('Esc also means no', existsSync(full))

await ask('delete karo')
await page.getByRole('dialog').waitFor()
await button('EMERGENCY STOP').evaluate((b) => b.click())
await page.getByText('Everything stopped').waitFor()
await wait(400)
check(
  'Emergency Stop closes the approval and keeps the file',
  existsSync(full) && (await page.getByRole('dialog').count()) === 0
)

await ask('delete karo')
await page.getByRole('dialog').waitFor()
await wait(800)
await page.getByRole('dialog').getByRole('button').last().click()
await reply('Delete kar diya.')
check('after approval the file is gone', !existsSync(full))

// ---- Emergency Stop while answering ----
await ask('slow baat karo')
await page.getByText('lambi baat').first().waitFor()
await button('EMERGENCY STOP').click()
await page.getByText('Everything stopped').waitFor()
const saved = await page.evaluate(() => window.sage.call('app:snapshot'))
await wait(600)
const later = await page.evaluate(() => window.sage.call('app:snapshot'))
check(
  'Emergency Stop ends a running answer and keeps what was said',
  saved.messages.at(-1).text.endsWith('…') &&
    saved.messages.at(-1).text.length < 1500 &&
    later.messages.length === saved.messages.length
)

// ---- Apps ----
await ask('calculator kholo')
await reply('Calculator khul gaya.')
check('an app opens', !done(mock.last()).error, JSON.stringify(done(mock.last()).data))
await ask('calculator band karo')
const asked = await page
  .getByRole('dialog')
  .waitFor({ timeout: 8000 })
  .then(
    () => true,
    () => false
  )
if (asked) {
  const text = await page.getByRole('dialog').innerText()
  check('closing an app asks first', /Calculator/i.test(text))
  const ours = /Calculator/.test(text)
  await wait(700)
  await (ours ? page.getByRole('dialog').getByRole('button').last() : button("Don't allow")).click()
  await wait(2500)
  check('the app closes', ours && !done(mock.last()).error, JSON.stringify(done(mock.last())))
} else check('closing an app asks first', false, JSON.stringify(done(mock.last())))

// ---- Screen ----
await ask('meri screen dekho')
await page.getByText('Looking at your screen').waitFor()
check('an indicator shows while the screen is captured', true)
await reply('Screen dekh li.')
check('the picture reaches the model once', mock.last().images === 1)
await ask('Namaste')
await wait(1200)
check('the picture is not sent again later', mock.last().images === 0)

// ---- Sharing and camera ----
await button('Share screen').click()
await page.getByRole('dialog').getByRole('listitem').first().getByRole('button').waitFor()
await wait(400)
await shot('share')
await page.getByRole('dialog').getByRole('listitem').first().getByRole('button').click()
await page.getByText(/^Sharing /).waitFor()
await button('Turn on camera').click()
await page.getByText('Camera on').waitFor()
await wait(600)
await shot('sharing')
await ask('Namaste')
await until(() => mock.last().images === 2)
check('shared screen and camera are sent while they are on', mock.last().images === 2)
await button('EMERGENCY STOP').click()
await wait(500)
check(
  'Emergency Stop also ends sharing and the camera',
  (await page.getByText(/^Sharing |Camera on/).count()) === 0
)

// ---- Memory ----
await ask('yaad rakhna')
await reply('Yaad rakhungi.')
await ask('mera password yaad')
await wait(1500)
await page.getByRole('button', { name: 'Memory', exact: true }).click()
await page.getByText('User ko chai pasand hai').waitFor()
check('memory is saved and shown', true)
await page.getByLabel('New memory').fill('my password is 1234abcd')
await button('Add').click()
await page.getByText('Sage does not store secrets').waitFor()
const list = await page.evaluate(() => window.sage.call('memory:list', { search: '' }))
check('secrets are refused', list.length === 1, JSON.stringify(list.map((m) => m.text)))
await button('Dismiss').click()
await wait(400)
await shot('memory')
await page.getByRole('button', { name: /^Delete: / }).click()
await button('Delete').click()
await page.getByText('Nothing saved yet').waitFor()
check('memory can be deleted', true)

// ---- Tools page ----
await page.getByRole('button', { name: 'Tools', exact: true }).click()
await wait(500)
await shot('tools')
const count = (await page.evaluate(() => window.sage.call('app:snapshot'))).tools.length
check(
  'the tools page shows the real count',
  await page.getByText(`these ${count} things`).isVisible(),
  count
)

// ---- Errors and unknown tools ----
await page.getByRole('button', { name: 'Chat', exact: true }).click()
await ask('timer lagao')
await reply('Timer laga diya.')
await page.getByText('Chai ban gayi').waitFor()
check('a reminder rings', true)
await ask('galat tool')
await reply('Nahi hua: There is no tool')
check('an unknown tool is refused', true)
await ask('limit')
await page.getByText('Too many Gemini requests').waitFor()
check('friendly message for the API limit', true)

// ---- History ----
await button('All conversations').click()
await wait(400)
await shot('history')
check(
  'history lists the conversation',
  (await page.getByRole('button', { name: /^Namaste/ }).count()) > 0
)
await page.getByLabel('Search conversations').fill('zzzz')
await page.getByText('Nothing found').waitFor()
await page.getByLabel('Search conversations').fill('calculator')
await page
  .getByRole('button', { name: /^Namaste/ })
  .first()
  .waitFor()
check('search looks inside messages', true)
await button('Clear history').click()
await button('Clear all').click()
await page.getByText('Say or type something').waitFor()
check('history can be cleared', true)

check('no console errors or warnings', problems.length === 0, problems.slice(0, 4).join(' | '))
const logs = readdirSync(profile).filter((f) => f.endsWith('.log'))
check(
  'the key is in no log',
  logs.every((f) => !readFileSync(join(profile, f)).includes('test-key'))
)
writeFileSync(`${OUT}/last-request.json`, JSON.stringify(mock.last()?.body ?? null, null, 2))
await app.close()
mock.close()
finish()
