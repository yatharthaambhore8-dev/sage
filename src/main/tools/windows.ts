import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { app } from 'electron'
import { abortError } from '../errors'

export interface WindowInfo {
  id: number
  title: string
  app: string
  minimized: boolean
  focused: boolean
}

interface Operations {
  ping: [undefined, string]
  windows: [undefined, WindowInfo[]]
  focus: [{ id: number }, boolean]
  minimize: [{ id: number }, boolean]
  close: [{ id: number }, boolean]
  focused: [undefined, { id: number; title: string; app: string; isPassword: boolean }]
  type: [{ id: number; text: string }, boolean]
  press: [{ keys: number[] }, boolean]
  click: [{ x: number; y: number; button: 'left' | 'right'; times: number }, boolean]
  scroll: [{ id: number; amount: number }, boolean]
  lock: [undefined, boolean]
  power: [{ restart: boolean }, boolean]
  'cancel-power': [undefined, boolean]
  volume: [undefined, { volume: number; muted: boolean }]
  'set-volume': [{ level: number }, { volume: number; muted: boolean }]
  'set-mute': [{ muted: boolean }, { volume: number; muted: boolean }]
  brightness: [undefined, number]
  'set-brightness': [{ level: number }, number]
  apps: [undefined, { name: string; id: string }[]]
  launch: [{ id: string }, boolean]
  battery: [undefined, { percent: number; charging: boolean } | null]
  system: [
    undefined,
    {
      windows: string
      graphics: string[]
      disks: { drive: string; freeGB: number; sizeGB: number }[]
    }
  ]
}

interface Waiting {
  resolve: (value: never) => void
  reject: (error: Error) => void
}

/** Talks to resources/win-helper.ps1, a small program with a fixed list of Windows operations. */
class WindowsHelper {
  private child: ChildProcessWithoutNullStreams | null = null
  private waiting = new Map<number, Waiting>()
  private nextId = 1

  start(): void {
    if (this.child) return
    const script = app.isPackaged
      ? join(process.resourcesPath, 'win-helper.ps1')
      : join(app.getAppPath(), 'resources/win-helper.ps1')
    const child = spawn(
      join(
        process.env['SystemRoot'] ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe'
      ),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true }
    )
    this.child = child
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const r = JSON.parse(line) as { id: number; ok: boolean; value: never; error?: string }
        const w = this.waiting.get(r.id)
        this.waiting.delete(r.id)
        if (r.ok) w?.resolve(r.value)
        else w?.reject(new Error(r.error ?? 'Windows could not do that'))
      } catch {
        // Not an answer. Ignore.
      }
    })
    child.stderr.resume()
    const gone = (): void => {
      if (this.child === child) this.forget()
    }
    child.on('exit', gone)
    child.on('error', gone)
    child.stdin.on('error', gone)
  }

  /** Kills the helper. This also cuts off typing that is still running. It restarts when needed. */
  stop(): void {
    const child = this.child
    this.forget()
    child?.kill()
  }

  private forget(): void {
    this.child = null
    const left = [...this.waiting.values()]
    this.waiting.clear()
    for (const w of left) w.reject(new Error('The Windows helper stopped'))
  }

  call<K extends keyof Operations>(
    op: K,
    args: Operations[K][0],
    signal?: AbortSignal
  ): Promise<Operations[K][1]> {
    if (signal?.aborted) return Promise.reject(abortError())
    this.start()
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        this.waiting.delete(id)
        this.stop()
        reject(abortError())
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      const done = (): void => signal?.removeEventListener('abort', onAbort)
      this.waiting.set(id, {
        resolve: (v) => (done(), resolve(v)),
        reject: (e) => (done(), reject(e))
      })
      this.child!.stdin.write(JSON.stringify({ id, op, args: args ?? {} }) + '\n')
    })
  }
}

export const windows = new WindowsHelper()
