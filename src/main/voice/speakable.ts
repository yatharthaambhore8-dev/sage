export type SpeechLang = 'hi' | 'en'

const HI = `शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस
  इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस
  छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस
  अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ
  तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर
  सतहत्तर अठहत्तर उन्यासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे
  इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे`.split(/\s+/)
const EN =
  `zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen
  sixteen seventeen eighteen nineteen`.split(/\s+/)
const TENS = 'x x twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')

function below100(n: number, lang: SpeechLang): string {
  if (lang === 'hi') return HI[n]!
  if (n < 20) return EN[n]!
  return TENS[Math.floor(n / 10)]! + (n % 10 ? ` ${EN[n % 10]}` : '')
}

const UNITS: Record<SpeechLang, [number, string][]> = {
  hi: [
    [1e7, 'करोड़'],
    [1e5, 'लाख'],
    [1e3, 'हज़ार'],
    [100, 'सौ']
  ],
  en: [
    [1e9, 'billion'],
    [1e6, 'million'],
    [1e3, 'thousand'],
    [100, 'hundred']
  ]
}

export function numberToWords(n: number, lang: SpeechLang): string {
  if (n < 100) return below100(n, lang)
  for (const [size, word] of UNITS[lang]) {
    if (n >= size) {
      const rest = n % size
      const head = `${numberToWords(Math.floor(n / size), lang)} ${word}`
      return rest ? `${head} ${numberToWords(rest, lang)}` : head
    }
  }
  return ''
}

function spokenNumber(digits: string, lang: SpeechLang): string {
  const plain = digits.replaceAll(',', '')
  const [whole = '0', decimals] = plain.split('.')
  const each = (s: string): string => [...s].map((d) => below100(Number(d), lang)).join(' ')
  // Long numbers and numbers such as 007 are read digit by digit, like a phone number.
  const head =
    whole.length > 9 || (whole.length > 1 && whole.startsWith('0'))
      ? each(whole)
      : numberToWords(Number(whole), lang)
  return decimals ? `${head} ${lang === 'hi' ? 'दशमलव' : 'point'} ${each(decimals)}` : head
}

const SYMBOLS: Record<SpeechLang, [RegExp, string][]> = {
  hi: [
    [/%/g, ' प्रतिशत '],
    [/&/g, ' और '],
    [/₹\s?([\d,.]*\d)/g, ' $1 रुपये '],
    [/\$\s?([\d,.]*\d)/g, ' $1 डॉलर '],
    [/@/g, ' ऐट '],
    [/\+/g, ' प्लस '],
    [/°C?/g, ' डिग्री ']
  ],
  en: [
    [/%/g, ' percent '],
    [/&/g, ' and '],
    [/₹\s?([\d,.]*\d)/g, ' $1 rupees '],
    [/\$\s?([\d,.]*\d)/g, ' $1 dollars '],
    [/@/g, ' at '],
    [/\+/g, ' plus '],
    [/°C?/g, ' degrees ']
  ]
}

const MONTHS: Record<SpeechLang, string[]> = {
  hi: 'जनवरी फ़रवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर'.split(' '),
  en: 'January February March April May June July August September October November December'.split(
    ' '
  )
}

/**
 * Last clean-up before a sentence is spoken. Gemini is asked to write speakable words already.
 * This catches what it misses: links, markdown, emoji, symbols and digits.
 */
export function toSpeakable(text: string, lang: SpeechLang): string {
  let out = text
    .normalize('NFC')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/https?:\/\/(?:www\.)?([^\s/]+)\S*/g, '$1')
    .replace(/\p{Extended_Pictographic}|‍|️/gu, '')
    .replace(/[*_`#~|<>[\]{}\\]/g, ' ')
    // Day first, as in India: 13/12/2026.
    .replace(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g, (all, d: string, m: string, y: string) => {
      const month = MONTHS[lang][Number(m) - 1]
      return month ? `${Number(d)} ${month} ${y}` : all
    })
    .replace(/(?<=\d)\s*\/\s*(?=\d)/g, lang === 'hi' ? ' बटा ' : ' by ')
    .replaceAll('/', ' ')
    .replace(/(\d{1,2}):(\d{2})\b(?:\s*बजे)?/g, (_, h: string, m: string) =>
      Number(m)
        ? `${Number(h)} ${lang === 'hi' ? 'बजकर' : ''} ${Number(m)}${lang === 'hi' ? ' मिनट' : ''}`
        : `${Number(h)}${lang === 'hi' ? ' बजे' : " o'clock"}`
    )
  for (const [symbol, word] of SYMBOLS[lang]) out = out.replace(symbol, word)
  out = out
    .replace(/\d[\d,]*(?:\.\d+)?/g, (n) => ` ${spokenNumber(n.replace(/,$/, ''), lang)} `)
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?।])/g, '$1')
    .trim()
  return /[\p{L}]/u.test(out) ? out : ''
}
