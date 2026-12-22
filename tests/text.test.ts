import { describe, expect, test, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => 'C:\\x' },
  Notification: {},
  BrowserWindow: {}
}))
vi.mock('../src/main/db', () => ({ memories: {}, reminders: {}, activityLog: {} }))

const { numberToWords, toSpeakable } = await import('../src/main/voice/speakable')
const { ReplyParser } = await import('../src/main/ai/reply-parser')
const { looksSecret } = await import('../src/main/tools/personal')
const { explainGemini } = await import('../src/main/ai/gemini')

describe('speech text', () => {
  test('numbers become words', () => {
    expect(numberToWords(40, 'hi')).toBe('चालीस')
    expect(numberToWords(150000, 'hi')).toBe('एक लाख पचास हज़ार')
    expect(numberToWords(1234, 'en')).toBe('one thousand two hundred thirty four')
  })
  test('times and dates sound natural', () => {
    expect(toSpeakable('5:30 बजे', 'hi')).toBe('पाँच बजकर तीस मिनट')
    expect(toSpeakable('5:00 बजे', 'hi')).toBe('पाँच बजे')
    expect(toSpeakable('13/12/2026', 'hi')).toBe('तेरह दिसंबर दो हज़ार छब्बीस')
  })
  test('no digits or symbols are left for the voice', () => {
    for (const [text, lang] of [
      ['वॉल्यूम 40% है', 'hi'],
      ['₹1,250.50 का बिल, 5:30 बजे, 13/12/2026', 'hi'],
      ['The file is 2.5 GB at 18:05 & costs $20', 'en']
    ] as const) {
      expect(toSpeakable(text, lang)).not.toMatch(/[\d%₹$&/]/)
    }
  })
})

/** Feeds the text in pieces, because streaming can cut anywhere. */
function parse(text: string, size: number) {
  const heard: string[] = []
  const said: string[] = []
  const moods: (string | null)[] = []
  const shown: string[] = []
  const parser = new ReplyParser({
    onHeard: (t) => heard.push(t),
    onSay: (t, _lang, mood) => {
      said.push(t.trim())
      moods.push(mood)
    },
    onShow: (t) => shown.push(t)
  })
  for (let i = 0; i < text.length; i += size) parser.push(text.slice(i, i + size))
  parser.endRound()
  return { heard, said, moods, shown, text: parser.text }
}

describe('reply parser', () => {
  const reply =
    '<heard>Chrome kholo</heard>\n<say lang="hi">जी, खोलती हूँ। हो गया।</say>\n<show>Chrome khol diya. 3 < 5</show>'
  test.each([1, 2, 3, 7, 16, 500])('cut into pieces of %i', (size) => {
    const r = parse(reply, size)
    expect(r.heard).toEqual(['Chrome kholo'])
    expect(r.said).toEqual(['जी, खोलती हूँ।', 'हो गया।'])
    expect(r.text).toBe('Chrome khol diya. 3 < 5')
    expect(r.shown.join('')).not.toMatch(/<\/?(say|show|heard)/)
  })
  test.each([1, 5, 20, 500])('feelings reach the voice, in pieces of %i', (size) => {
    const r = parse(
      '<say lang="hi" mood="angry">बस कर यार! सो जा!</say><say mood="loving" lang="hi">चल, आजा।</say>' +
        '<say lang="hi" mood="constructor">ठीक है।</say><say lang="hi">हाँ।</say><show>So ja!</show>',
      size
    )
    expect(r.said).toEqual(['बस कर यार!', 'सो जा!', 'चल, आजा।', 'ठीक है।', 'हाँ।'])
    expect(r.moods).toEqual(['angry', 'angry', 'loving', null, null])
    expect(r.text).toBe('So ja!')
  })
  test('an answer without tags is still shown and spoken', () => {
    const r = parse('Hello there.', 4)
    expect(r.text).toBe('Hello there.')
    expect(r.said).toHaveLength(1)
  })
  test('silence gives nothing', () => {
    const r = parse('<heard></heard>', 5)
    expect([r.heard, r.said, r.text]).toEqual([[], [], ''])
  })
})

test('secrets are recognised, normal facts are not', () => {
  for (const secret of [
    'my password is hunter2',
    'OTP 482911',
    'मेरा पासवर्ड abc है',
    'card 4111 1111 1111 1111',
    'fakekey1234567890abcdefghij',
    'UPI PIN 1234'
  ]) {
    expect(looksSecret(secret), secret).toBe(true)
  }
  for (const fact of [
    'Chai pasand hai',
    'Born in 1999',
    'Bhai ka naam Rahul hai',
    'Lives on floor 12'
  ]) {
    expect(looksSecret(fact), fact).toBe(false)
  }
})

test('Gemini errors become friendly and repeat nothing private', () => {
  const problem = (e: unknown): unknown => (explainGemini(e) as { problem?: string }).problem
  expect(problem({ status: 400, message: 'API key not valid' })).toBe('bad-key')
  expect(problem({ status: 429 })).toBe('limit')
  expect(problem({ status: 503 })).toBe('error')
  expect(problem(new TypeError('fetch failed'))).toBe('offline')
  expect(JSON.stringify(explainGemini({ status: 418, message: 'key=PRIVATE' }))).not.toContain(
    'PRIVATE'
  )
})
