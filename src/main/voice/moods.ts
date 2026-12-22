/**
 * How each feeling changes the voice. The cloned voice takes its feeling from the words, and its
 * own emotion setting made no measurable difference, so only pace and loudness change here.
 * The Gemini voice follows `style`.
 */
export const MOODS = {
  happy: { pace: 1.04, volume: 1, style: 'happy and bright, with a smile' },
  excited: { pace: 1.1, volume: 1, style: 'very excited, fast and full of energy' },
  playful: { pace: 1.04, volume: 1, style: 'teasing and playful, close to laughing' },
  loving: { pace: 0.94, volume: 0.8, style: 'tender, sweet and full of love' },
  intimate: { pace: 0.9, volume: 0.65, style: 'very soft and close, almost a whisper' },
  passionate: { pace: 1.04, volume: 1, style: 'intense and passionate' },
  sad: { pace: 0.9, volume: 0.75, style: 'sad and quiet' },
  worried: { pace: 0.96, volume: 0.9, style: 'worried and caring' },
  hurt: { pace: 0.92, volume: 0.8, style: 'hurt and a little sulky' },
  angry: { pace: 1.1, volume: 1, style: 'angry, sharp and scolding' },
  serious: { pace: 0.97, volume: 0.95, style: 'serious and steady' }
} as const

export type Mood = keyof typeof MOODS

export const toMood = (text: string | undefined): Mood | null =>
  text && Object.hasOwn(MOODS, text) ? (text as Mood) : null
