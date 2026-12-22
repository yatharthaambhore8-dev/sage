import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { VoiceStatus } from '../../shared/types'
import { emit } from '../bus'
import { abortError, FriendlyError, isAbort } from '../errors'
import { getSettings } from '../settings'
import { forgetPackages, installVoice, isVoiceInstalled, voicePaths } from './install'
import { MOODS } from './moods'
import { ON_IT, OPENERS } from './openers'
import type { SpeechLang } from './speakable'
import type { Sentence, VoiceProvider } from './speaker'

const PROBLEMS: Record<string, [string, string]> = {
  'gpu-memory': [
    'The graphics card is out of memory',
    'Close a game or another heavy app, then try again.'
  ],
  'no-gpu': [
    'No NVIDIA graphics card was found',
    'The cloned voice needs one. Update the NVIDIA driver and restart Sage.'
  ],
  'no-reference': ['The voice clip is missing', 'Choose a voice clip in Settings > Voice.'],
  'too-short': ['The voice clip is too short', 'Use a clear clip of 10 seconds or more.']
}
const explain = (code: string): FriendlyError => {
  const [title, body] = PROBLEMS[code] ?? [
    'The cloned voice had a problem',
    'Restart Sage. If it happens again, use the Gemini voice in Settings.'
  ]
  return new FriendlyError(title, body)
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(new Error('port'))
      )
    })
  })

/** Runs the Python voice service and talks to it over 127.0.0.1 with a secret made at each launch. */
class ChatterboxService implements VoiceProvider {
  private child: ChildProcess | null = null
  private url = ''
  private token = ''
  /** The running service has replied at least once. */
  private answered = false
  private current: VoiceStatus = { state: 'stopped', detail: '', progress: null }
  private installing: AbortController | null = null
  /** Finished sound of short sentences that come up again and again. */
  private readonly ready = new Map<string, Uint8Array>()
  private preparing: AbortController | null = null
  private prepareTimer: NodeJS.Timeout | undefined

  get status(): VoiceStatus {
    return this.current
  }

  private set(state: VoiceStatus['state'], detail = '', progress: number | null = null): void {
    this.current = { state, detail, progress }
    emit({ type: 'voice', voice: this.current })
    if (state === 'ready') this.prepareSoon(300)
  }

  async start(): Promise<void> {
    if (this.child || this.installing || getSettings().voiceEngine !== 'cloned') return
    if (!isVoiceInstalled()) return this.set('not-installed')
    const paths = voicePaths()
    this.set('starting')

    // Holds the place while waiting for a port, so a second start() does nothing.
    const token = randomBytes(32).toString('hex')
    const port = await freePort()
    if (this.child) return
    const child = spawn(
      paths.python,
      [
        join(paths.service, 'server.py'),
        `--port=${port}`,
        `--models=${paths.models}`,
        `--reference=${paths.reference}`
      ],
      {
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'],
        env: {
          ...process.env,
          SAGE_VOICE_TOKEN: token,
          PYTHONUTF8: '1',
          PYTHONDONTWRITEBYTECODE: '1',
          // Everything is already on this PC. Never go online.
          HF_HUB_OFFLINE: '1',
          TRANSFORMERS_OFFLINE: '1',
          ELECTRON_RUN_AS_NODE: undefined
        }
      }
    )
    this.child = child
    this.url = `http://127.0.0.1:${port}`
    this.token = token
    this.answered = false
    child.stderr?.resume()
    const gone = (): void => {
      if (this.child !== child) return
      this.child = null
      if (this.answered) return this.set('error', explain('').title)
      // It ended before it could even answer, so its files are damaged.
      void forgetPackages().then(() =>
        this.set('not-installed', 'The voice engine is damaged. Install it again to repair it.')
      )
    }
    child.on('exit', gone)
    child.on('error', gone)
    void this.waitUntilReady(child)
  }

  private async waitUntilReady(child: ChildProcess): Promise<void> {
    for (let i = 0; i < 360 && this.child === child; i++) {
      await new Promise((r) => setTimeout(r, 500))
      const health = await this.request('/health', undefined, AbortSignal.timeout(3000))
        .then((r) => r.json() as Promise<{ status: string; detail: string }>)
        .catch(() => null)
      if (this.child !== child) return
      if (health) this.answered = true
      if (health?.status === 'ready') return this.set('ready')
      // Running, but it needs a clip first. replaceReference() finishes the job.
      if (health?.status === 'no-reference') return this.set('error', explain('no-reference').title)
      if (health?.status === 'error') {
        this.stop()
        return this.set('error', explain(health.detail).title)
      }
    }
    if (this.child === child) {
      this.stop()
      this.set('error', 'The voice took too long to start')
    }
  }

  stop(): void {
    const child = this.child
    this.child = null
    child?.kill()
    if (child) this.set('stopped')
  }

  private request(path: string, body: unknown, signal: AbortSignal): Promise<Response> {
    return fetch(this.url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-sage-token': this.token, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal
    })
  }

  async speak(sentence: Sentence, signal: AbortSignal): Promise<Uint8Array> {
    if (this.current.state === 'starting') await this.whenStarted(signal)
    if (this.current.state !== 'ready') {
      if (this.current.state === 'not-installed') {
        throw new FriendlyError(
          "Sage's voice is not installed yet",
          'Install it in Settings > Voice.'
        )
      }
      void this.start()
      throw new FriendlyError(
        this.current.detail || "Sage's voice is not running",
        'It is being restarted.'
      )
    }
    // Prepared openers have one neutral sound. Starting at once matters more than the mood there.
    const known = this.ready.get(this.key(sentence.text, sentence.lang))
    if (known) return known
    await this.makeRoom()
    return this.make(sentence, signal)
  }

  private key(text: string, lang: SpeechLang): string {
    const { speed, expressiveness } = getSettings()
    return [lang, speed, expressiveness, text.trim()].join('|')
  }

  /** Makes the short openers while nothing else is going on. */
  private prepareSoon(ms: number): void {
    clearTimeout(this.prepareTimer)
    this.prepareTimer = setTimeout(() => void this.prepare(), ms)
  }

  private async prepare(): Promise<void> {
    if (this.preparing || this.current.state !== 'ready') return
    const controller = new AbortController()
    this.preparing = controller
    try {
      for (const lang of ['hi', 'en'] as const) {
        for (const text of [...ON_IT[lang], ...OPENERS[lang]]) {
          const key = this.key(text, lang)
          if (this.ready.has(key)) continue
          // These are heard often, so they get full quality.
          this.ready.set(
            key,
            await this.make({ text, lang, mood: null, quick: false }, controller.signal)
          )
        }
      }
    } catch {
      // A real sentence came first, or the voice stopped. The rest is made later.
    } finally {
      if (this.preparing === controller) this.preparing = null
    }
  }

  /** Drops preparation work, so a real sentence starts at once. It goes on when things are quiet. */
  async makeRoom(): Promise<void> {
    this.prepareSoon(8000)
    if (!this.preparing) return
    this.preparing.abort()
    this.preparing = null
    await this.cancel()
  }

  private async make(
    { text, lang, mood, quick }: Sentence,
    signal: AbortSignal
  ): Promise<Uint8Array> {
    const { speed, expressiveness } = getSettings()
    const reply = await this.request(
      '/speak',
      {
        text: text.slice(0, 600),
        lang,
        speed: Math.min(1.4, Math.max(0.7, speed * (mood ? MOODS[mood].pace : 1))),
        volume: mood ? MOODS[mood].volume : 0.9,
        expressiveness,
        quick
      },
      AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    ).catch((error: unknown) => {
      if (isAbort(error, signal)) throw abortError()
      throw explain('')
    })
    if (!reply.ok) {
      const { detail } = (await reply.json().catch(() => ({}))) as { detail?: string }
      if (detail === 'cancelled') throw abortError()
      throw explain(detail ?? '')
    }
    return new Uint8Array(await reply.arrayBuffer())
  }

  /** Right after launch the model is still loading. Wait a little before using the backup voice. */
  private async whenStarted(signal: AbortSignal): Promise<void> {
    for (let i = 0; i < 100 && this.current.state === 'starting'; i++) {
      if (signal.aborted) throw abortError()
      await new Promise((r) => setTimeout(r, 200))
    }
  }

  /** Drops what is being generated, so the next answer does not have to wait for it. */
  cancel(): Promise<void> {
    if (this.current.state !== 'ready') return Promise.resolve()
    // Preparation work is dropped too. Try again when things are quiet.
    if (this.preparing) this.prepareSoon(8000)
    return this.request('/cancel', {}, AbortSignal.timeout(2000)).then(
      () => undefined,
      () => undefined
    )
  }

  async install(): Promise<void> {
    if (this.installing) return
    this.stop()
    const controller = new AbortController()
    this.installing = controller
    try {
      await installVoice(controller.signal, (detail, progress) =>
        this.set('installing', detail, progress)
      )
      this.installing = null
      await this.start()
    } catch (error) {
      this.installing = null
      if (isAbort(error, controller.signal)) return this.set('not-installed')
      const detail = error instanceof FriendlyError ? error.title : 'The voice install stopped'
      this.set('not-installed', detail)
      throw error instanceof FriendlyError
        ? error
        : new FriendlyError(detail, 'Press Install again. It continues where it stopped.')
    }
  }

  cancelInstall(): void {
    this.installing?.abort()
  }

  /** The chosen file is only read. Sage keeps its own cleaned copy on this PC. */
  async replaceReference(source: string): Promise<void> {
    if (!this.child || this.current.state === 'starting') {
      throw new FriendlyError(
        "Sage's voice is not running",
        'Wait until it is ready, then try again.'
      )
    }
    const reply = await this.request('/reference', { source }, AbortSignal.timeout(60_000))
    if (!reply.ok) {
      const { detail } = (await reply.json().catch(() => ({}))) as { detail?: string }
      throw detail && PROBLEMS[detail]
        ? explain(detail)
        : new FriendlyError("That clip can't be used", 'Choose a clear MP3 or WAV recording.')
    }
    this.ready.clear()
    this.set('ready')
  }
}

export const voiceService = new ChatterboxService()
