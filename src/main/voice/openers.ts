import type { SpeechLang } from './speakable'

/**
 * Short first sentences. Their sound is made in advance, so Sage starts talking at once while the
 * rest of the answer is still being made. The AI is asked to begin with one of them when it fits.
 */
export const OPENERS: Record<SpeechLang, string[]> = {
  hi: [
    'हो गया।',
    'हाँ, सुन।',
    'हाँ, बताती हूँ।',
    'अच्छा, सुन।',
    'हाँ, ठीक है।',
    'मिल गया।',
    'अरे यार, नहीं हुआ।',
    'हाँ भाई, बोल।',
    'अरे वाह!',
    'ओहो!',
    'अरे पागल!',
    'बस कर यार!',
    'अरे, क्या हुआ?',
    'इधर आ, सुन।'
  ],
  en: ['Done.', 'Okay, so.', 'Yeah, sure.', 'Hmm, that failed.', 'Oh wow!', 'Oh no.']
}

/** Said by the app itself when a spoken request needs a tool, so there is no silent wait. */
export const ON_IT: Record<SpeechLang, string[]> = {
  hi: ['हाँ, एक सेकंड।', 'रुक, देखती हूँ।', 'हाँ, करती हूँ।'],
  en: ['One second.', 'On it.']
}
