// Tests a whole spoken conversation with the real local voice and a stand-in for Gemini.
// Speech comes from a WAV file instead of the microphone. You will hear Sage talk.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { check, finish, open, OUT, until, wait } from './harness.mjs'
import { startMock } from './mock-gemini.mjs'

// ---- Build the "microphone": 2 s quiet, sentence, 9 s quiet, sentence, quiet ----
const dir = 'voice-samples/multilingual'
const clip = readFileSync(join(dir, readdirSync(dir).filter((f) => f.endsWith('.wav'))[0]))
let at = 12
while (clip.toString('ascii', at, at + 4) !== 'data') at += 8 + clip.readUInt32LE(at + 4)
const rate = clip.readUInt32LE(24)
const format = clip.readUInt16LE(20)
const raw = clip.subarray(at + 8, at + 8 + clip.readUInt32LE(at + 4))
const speech =
  format === 3
    ? Float32Array.from({ length: raw.length / 4 }, (_, i) => raw.readFloatLE(i * 4))
    : Float32Array.from({ length: raw.length / 2 }, (_, i) => raw.readInt16LE(i * 2) / 32768)
const quiet = (s) =>
  new Float32Array(Math.round(rate * s)).map(() => (Math.random() - 0.5) * 0.0008)
const parts = [quiet(2), speech, quiet(9), speech, quiet(60)]
const total = parts.reduce((n, p) => n + p.length, 0)
const wav = Buffer.alloc(44 + total * 2)
wav.write('RIFF', 0)
wav.writeUInt32LE(36 + total * 2, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(rate, 24)
wav.writeUInt32LE(rate * 2, 28)
wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(total * 2, 40)
let o = 44
for (const p of parts) for (const s of p) o = wav.writeInt16LE(Math.round(s * 0.8 * 32767), o)
const mic = join(tmpdir(), 'sage-fake-mic.wav')
writeFileSync(mic, wav)

let turn = 0
const mock = await startMock(async (r) => {
  const mood = /^mood (\w+)/.exec(r.text)?.[1]
  if (mood) {
    return {
      text: `<say lang="hi" mood="${mood}">तू आज फिर देर से आया है, मैं कब से देख रही थी।</say><show>${mood} ok</show>`
    }
  }
  if (!r.audio) return { text: '<say lang="hi">ठीक है।</say><show>Theek hai.</show>' }
  turn++
  return turn === 1
    ? {
        text: '<heard>Pehla sawaal</heard><say lang="hi">हाँ, बताती हूँ। यह एक लंबा जवाब है, ताकि बीच में रोकने की जाँच हो सके। मैं आराम से बोलती रहूँगी। आज का दिन बहुत अच्छा है, और मौसम भी साफ़ है।</say><show>Ji, batati hoon. Yeh ek lamba jawab hai.</show>'
      }
    : {
        text: '<heard>Doosra sawaal</heard><say lang="hi">जी, सुन रही हूँ।</say><show>Ji, sun rahi hoon.</show>'
      }
})

const { app, page, problems, profile } = await open({
  env: { GOOGLE_GEMINI_BASE_URL: mock.url },
  args: [
    '--mute-audio',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${mic}%noloop`
  ]
})
const snapshot = () => page.evaluate(() => window.sage.call('app:snapshot'))
await page.evaluate(() => window.sage.call('settings:set-key', { key: 'test-key' }))

// ---- Voice service ----
let voice = (await snapshot()).voice
console.log('  voice at launch:', voice.state)
const t0 = Date.now()
if (voice.state === 'not-installed') {
  void page.evaluate(() => window.sage.call('voice:install').catch(() => undefined))
  let lastDetail = ''
  await until(async () => {
    voice = (await snapshot()).voice
    if (voice.detail !== lastDetail) console.log('  ', (lastDetail = voice.detail))
    return voice.state === 'ready' || voice.state === 'error'
  }, 560_000)
} else {
  await until(
    async () => ['ready', 'error'].includes((voice = (await snapshot()).voice).state),
    120_000
  )
}
check(
  'the voice service is ready',
  voice.state === 'ready',
  `${voice.detail} ${((Date.now() - t0) / 1000).toFixed(1)} s`
)

await wait(45_000) // Sage prepares her short openers now.

// ---- Follow what the interface shows ----
await page.evaluate(() => {
  window.log = []
  const start = performance.now()
  let last = ''
  setInterval(() => {
    const now = document.querySelector('main [role=status] p')?.textContent
    if (now !== last) window.log.push([Math.round(performance.now() - start), (last = now)])
  }, 20)
  window.sage.onEvent((e) => {
    if (['speech', 'speech-end', 'silence', 'phase', 'message'].includes(e.type))
      window.log.push([
        Math.round(performance.now() - start),
        `· ${e.type} ${e.phase ?? e.text ?? e.message?.text ?? ''}`
      ])
  })
})
await page.getByRole('button', { name: 'Turn on microphone' }).click()
await page.getByText('Listening', { exact: true }).waitFor()
await page.getByText('Speaking', { exact: true }).waitFor({ timeout: 25_000 })
const row = page
  .locator('dt', { hasText: 'Last reply after' })
  .locator('xpath=following-sibling::dd')
const delay = parseFloat(await row.innerText())
check('spoken question gets a spoken answer', true)
check('first sound under 3 s, without real Gemini time', delay < 3, `${delay} s`)
let peak = 0
for (let i = 0; i < 20; i++) {
  peak = Math.max(
    peak,
    await page.evaluate(() =>
      Number(document.querySelector('.character-figure canvas').style.opacity)
    )
  )
  await wait(60)
}
check('the glow follows her voice', peak > 0.55, peak)
await page.screenshot({ path: `${OUT}/speaking.png` })

// The second sentence in the file starts while Sage is still talking.
const second = await until(
  async () => (await snapshot()).messages.some((m) => m.text === 'Doosra sawaal'),
  25_000
)
check('talking over Sage interrupts her and starts a new turn', second)
const log = await page.evaluate(() => window.log)
console.log(log.map(([t, s]) => `   ${(t / 1000).toFixed(2)}  ${s}`).join('\n'))
await page.getByRole('log').getByText('Ji, sun rahi hoon.').last().waitFor()
await page.getByText('Listening', { exact: true }).waitFor({ timeout: 15_000 })
check('listens again after the answer', true)
const sent = mock.seen.filter((s) => s.audio)
check(
  'each question is sent once, and both are understood',
  sent.length === 2 && log.some(([, s]) => s.includes('Pehla sawaal')),
  sent.length
)
const audio = Buffer.from(
  sent[0].body.input.at(-1).content.find((c) => c.type === 'audio').data,
  'base64'
)
check(
  'recording is 16 kHz and about as long as the sentence',
  audio.readUInt32LE(24) === 16000 &&
    Math.abs((audio.length - 44) / 32000 - speech.length / rate) < 1.6,
  `${((audio.length - 44) / 32000).toFixed(1)} s sent, ${(speech.length / rate).toFixed(1)} s spoken`
)
writeFileSync(`${OUT}/recorded.wav`, audio)

// ---- Emergency Stop while speaking ----
await page.evaluate(() => window.sage.call('voice:preview'))
await page.getByText('Speaking', { exact: true }).waitFor({ timeout: 15_000 })
await page.getByRole('button', { name: 'EMERGENCY STOP' }).click()
const silent = await until(
  async () => (await page.getByText('Speaking', { exact: true }).count()) === 0,
  1000
)
await wait(2500)
check(
  'Emergency Stop silences her, and she stays silent',
  silent && (await page.getByText('Speaking', { exact: true }).count()) === 0
)

// ---- Feelings ----
await page.evaluate(() => {
  window.clips = []
  window.sage.onEvent((e) => {
    if (e.type !== 'speech') return
    const pcm = new Int16Array(e.audio.slice(44).buffer)
    const power = pcm.reduce((sum, s) => sum + (s / 32768) ** 2, 0) / pcm.length
    window.clips.push({ seconds: pcm.length / 24000, db: 10 * Math.log10(power) })
  })
})
const feel = {}
for (const mood of ['angry', 'intimate']) {
  const before = await page.evaluate(() => window.clips.length)
  await page.evaluate((text) => window.sage.call('chat:send', { text }), `mood ${mood}`)
  await until(async () => (await page.evaluate(() => window.clips.length)) > before, 20_000)
  feel[mood] = await page.evaluate(() => window.clips.at(-1))
}
check(
  'intimate is spoken slower and softer than angry',
  feel.intimate?.seconds > feel.angry?.seconds && feel.intimate?.db < feel.angry?.db - 1.5,
  JSON.stringify(feel)
)
check('no console errors or warnings', problems.length === 0, problems.join(' | '))
await wait(4500)
console.log(readFileSync(join(profile, 'timings.log'), 'utf8'))
await app.close()
mock.close()
finish()
