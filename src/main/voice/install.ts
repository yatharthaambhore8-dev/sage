import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app } from 'electron'
import { abortError, FriendlyError, isAbort } from '../errors'

interface ModelFile {
  path: string
  url: string
  size: number
  sha256: string
}

type Progress = (detail: string, progress: number) => void

const NEEDED_BYTES = 12e9

/** The voice lives outside OneDrive and outside the app, so updates do not download it again. */
export function voicePaths() {
  const root = join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'Sage', 'voice')
  const base = app.isPackaged ? process.resourcesPath : app.getAppPath()
  return {
    root,
    service: join(base, 'voice-service'),
    uv: app.isPackaged ? join(base, 'uv.exe') : 'uv',
    venv: join(root, '.venv'),
    python: join(root, '.venv', 'Scripts', 'python.exe'),
    models: join(root, 'models'),
    reference: join(root, 'reference.wav'),
    /** Written when every package is in place. */
    packages: join(root, 'packages.txt'),
    /** Holds a fingerprint of the installed packages. Written when everything is done. */
    marker: join(root, 'installed.txt')
  }
}

const modelFiles = (): ModelFile[] =>
  (
    JSON.parse(readFileSync(join(voicePaths().service, 'models.json'), 'utf8')) as {
      files: ModelFile[]
    }
  ).files

const packagesFingerprint = (): string =>
  createHash('sha256')
    .update(readFileSync(join(voicePaths().service, 'requirements.txt')))
    .digest('hex')

export function isVoiceInstalled(): boolean {
  const { marker, python, models } = voicePaths()
  return (
    existsSync(python) &&
    existsSync(marker) &&
    readFileSync(marker, 'utf8') === packagesFingerprint() &&
    modelFiles().every((f) => existsSync(join(models, f.path)))
  )
}

function runUv(args: string[], signal: AbortSignal, onLine: (line: string) => void): Promise<void> {
  const { uv, service } = voicePaths()
  return new Promise((resolve, reject) => {
    const child = spawn(uv, args, { cwd: service, windowsHide: true, signal })
    let tail = ''
    const read = (data: Buffer): void => {
      tail = (tail + data.toString()).slice(-2000)
      onLine(data.toString())
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('error', (e) => reject(signal.aborted ? abortError() : e))
    child.on('exit', (code) => {
      if (signal.aborted) reject(abortError())
      else if (code === 0) resolve()
      else {
        reject(
          /error sending request|dns|connect|timed out/i.test(tail)
            ? new FriendlyError(
                'The download was interrupted',
                'Check the internet and press Install again. It continues where it stopped.'
              )
            : new FriendlyError('The voice packages did not install', tail.trim().slice(-300))
        )
      }
    })
  })
}

/** Makes the next install rebuild the engine. The downloaded voice model files stay. */
export async function forgetPackages(): Promise<void> {
  const { marker, packages } = voicePaths()
  await rm(marker, { force: true })
  await rm(packages, { force: true })
}

async function hashOf(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file, { highWaterMark: 1 << 22 }), hash, { signal })
  return hash.digest('hex')
}

/** Downloads one file, continuing a half-finished one, and checks it before using it. */
export async function download(
  file: ModelFile,
  target: string,
  signal: AbortSignal,
  onBytes: (done: number) => void
): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  const partial = `${target}.part`
  for (let attempt = 1; ; attempt++) {
    const have = await stat(partial).then(
      (s) => s.size,
      () => 0
    )
    try {
      if (have < file.size) {
        const reply = await fetch(file.url, {
          signal,
          headers: have ? { Range: `bytes=${have}-` } : {}
        })
        if (!reply.ok || !reply.body) throw new Error(`HTTP ${reply.status}`)
        // 206 means the server continues from where we stopped. 200 means it starts over.
        const resumed = reply.status === 206
        let done = resumed ? have : 0
        const body = Readable.fromWeb(reply.body as never)
        body.on('data', (chunk: Buffer) => {
          done += chunk.length
          onBytes(done)
        })
        await pipeline(body, createWriteStream(partial, { flags: resumed ? 'a' : 'w' }), { signal })
      }
      if ((await hashOf(partial, signal)) !== file.sha256) {
        await rm(partial, { force: true })
        throw new Error('The file was damaged')
      }
      await rename(partial, target)
      return
    } catch (error) {
      if (isAbort(error, signal)) throw abortError()
      if (attempt >= 5) {
        throw new FriendlyError(
          'The voice download was interrupted',
          'Check the internet and press Install again. It continues where it stopped.'
        )
      }
      await new Promise((r) => setTimeout(r, attempt * 2000))
    }
  }
}

export async function installVoice(signal: AbortSignal, progress: Progress): Promise<void> {
  const paths = voicePaths()
  await mkdir(paths.root, { recursive: true })
  const files = modelFiles()
  const missing = files.filter((f) => !existsSync(join(paths.models, f.path)))

  if (missing.length === files.length) {
    const disk = await statfs(paths.root)
    if (disk.bavail * disk.bsize < NEEDED_BYTES) {
      throw new FriendlyError(
        'Not enough free space for the voice',
        'It needs about 12 GB free on this drive while installing.'
      )
    }
  }

  // 1. Python and packages, about a third of the work.
  progress('Getting the voice engine ready', 0.02)
  const packagesReady =
    existsSync(paths.python) &&
    existsSync(paths.packages) &&
    readFileSync(paths.packages, 'utf8') === packagesFingerprint()
  if (!packagesReady) {
    // An install that was paused can leave half-copied packages that look complete, so start this
    // part over. Finished downloads are kept by uv and are not fetched again.
    await rm(paths.marker, { force: true })
    await rm(paths.packages, { force: true })
    await runUv(['venv', '--clear', '--python', '3.11', paths.venv], signal, () => undefined)
  }
  let seen = 0.03
  if (!packagesReady)
    await runUv(
      [
        'pip',
        'sync',
        'requirements.txt',
        '--python',
        paths.python,
        '--extra-index-url',
        'https://download.pytorch.org/whl/cu124',
        '--index-strategy',
        'unsafe-best-match'
      ],
      signal,
      () =>
        progress(
          'Installing the voice engine (about 2.5 GB)',
          (seen = Math.min(0.33, seen + 0.004))
        )
    )
  await writeFile(paths.packages, packagesFingerprint())

  // 2. Voice model files.
  const total = files.reduce((sum, f) => sum + f.size, 0)
  let finished = total - missing.reduce((sum, f) => sum + f.size, 0)
  let last = 0
  for (const file of missing) {
    await download(file, join(paths.models, file.path), signal, (done) => {
      if (Date.now() - last < 400) return
      last = Date.now()
      const gb = (n: number): string => (n / 1e9).toFixed(1)
      progress(
        `Downloading the voice, ${gb(finished + done)} of ${gb(total)} GB`,
        0.34 + (0.65 * (finished + done)) / total
      )
    })
    finished += file.size
  }
  await writeFile(paths.marker, packagesFingerprint())
}
