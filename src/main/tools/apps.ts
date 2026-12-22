import { z } from 'zod'
import { defineTool, ToolError } from './registry'
import { windows, type WindowInfo } from './windows'

const clean = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** How well a name matches what was asked for. 0 means not at all. */
export function matchScore(wanted: string, name: string): number {
  const w = clean(wanted)
  const n = clean(name)
  if (!w || !n) return 0
  const shorter = n.length / 100
  if (w === n) return 100
  if (n.startsWith(`${w} `)) return 80 - shorter
  const words = n.split(' ')
  if (words.includes(w)) return 70 - shorter
  if (w.split(' ').every((part) => words.some((x) => x.startsWith(part)))) return 60 - shorter
  if (n.replaceAll(' ', '').includes(w.replaceAll(' ', ''))) return 40 - shorter
  return 0
}

const ALIASES: Record<string, string> = {
  chrome: 'Google Chrome',
  vscode: 'Visual Studio Code',
  'vs code': 'Visual Studio Code',
  explorer: 'File Explorer',
  'file manager': 'File Explorer',
  calc: 'Calculator',
  cmd: 'Command Prompt',
  edge: 'Microsoft Edge'
}

/** Programs that run commands. Opening them or typing into them always needs approval. */
const COMMAND_APPS =
  /\b(command prompt|cmd|powershell|powershell_ise|pwsh|terminal|windowsterminal|conhost|openconsole|run|registry editor|regedit|git bash|git cmd|mintty|wsl|ubuntu|debian|python|pythonw|idle|node|node js|nodejs)\b/i

export const runsCommands = (name: string): boolean => COMMAND_APPS.test(name)

export async function findWindow(wanted: string, signal: AbortSignal): Promise<WindowInfo> {
  const open = await windows.call('windows', undefined, signal)
  const alias = ALIASES[wanted.toLowerCase().trim()] ?? wanted
  const [best] = open
    .map((w) => ({
      w,
      score: Math.max(
        matchScore(wanted, w.app),
        matchScore(alias, w.title),
        matchScore(wanted, w.title)
      )
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
  if (!best) {
    const list = open.map((w) => `${w.app}: ${w.title}`).join('; ') || 'none'
    throw new ToolError(`No open window matches "${wanted}". Open windows: ${list}`)
  }
  return best.w
}

const which = z.object({
  name: z.string().min(1).max(120).describe('App name or part of the window title, in English')
})

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export function registerAppTools(): void {
  defineTool({
    name: 'open_app',
    title: 'Open app',
    group: 'Apps',
    description: 'Opens an installed Windows app, for example Chrome, Notepad or WhatsApp.',
    asksFirst: 'sometimes',
    input: z.object({ name: z.string().min(1).max(120).describe('App name in English') }),
    label: ({ name }) => `Open ${name}`,
    async prepare({ name }, { signal }) {
      const alias = ALIASES[name.toLowerCase().trim()] ?? name
      const apps = await windows.call('apps', undefined, signal)
      const [best] = apps
        .map((app) => ({
          app,
          score: Math.max(matchScore(alias, app.name), matchScore(name, app.name))
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
      if (!best) throw new ToolError(`No installed app matches "${name}"`)
      return best.app
    },
    approval: (app) =>
      runsCommands(app.name)
        ? {
            title: 'Open a program that can run commands?',
            details: [{ name: 'Program', value: app.name }],
            confirm: 'Open',
            danger: true
          }
        : null,
    async run(app, _args, { signal }) {
      const before = new Set((await windows.call('windows', undefined, signal)).map((w) => w.id))
      await windows.call('launch', { id: app.id }, signal)
      for (let i = 0; i < 25; i++) {
        await pause(400)
        const now = await windows.call('windows', undefined, signal)
        const shown =
          now.find((w) => !before.has(w.id)) ??
          now.find(
            (w) =>
              w.focused && Math.max(matchScore(app.name, w.title), matchScore(app.name, w.app)) > 0
          )
        if (shown) {
          if (!shown.focused) await windows.call('focus', { id: shown.id }, signal)
          return { data: { opened: app.name, window: shown.title } }
        }
      }
      throw new ToolError(`Windows was asked to open ${app.name}, but no window has appeared yet`)
    }
  })

  defineTool({
    name: 'list_windows',
    title: 'List open windows',
    group: 'Apps',
    description: 'Lists the apps and windows that are open now.',
    input: z.object({}),
    async run(_plan, _args, { signal }) {
      const open = await windows.call('windows', undefined, signal)
      return { data: { untrusted_windows: open.map(({ id: _id, ...w }) => w) } }
    }
  })

  defineTool({
    name: 'focus_window',
    title: 'Switch to window',
    group: 'Apps',
    description: 'Brings an open window to the front.',
    input: which,
    label: ({ name }) => `Switch to ${name}`,
    prepare: ({ name }, { signal }) => findWindow(name, signal),
    async run(w, _args, { signal }) {
      if (!(await windows.call('focus', { id: w.id }, signal))) {
        throw new ToolError('Windows did not bring that window to the front')
      }
      return { data: { focused: w.title } }
    }
  })

  defineTool({
    name: 'minimize_window',
    title: 'Minimize window',
    group: 'Apps',
    description: 'Minimizes an open window.',
    input: which,
    label: ({ name }) => `Minimize ${name}`,
    prepare: ({ name }, { signal }) => findWindow(name, signal),
    async run(w, _args, { signal }) {
      if (!(await windows.call('minimize', { id: w.id }, signal))) {
        throw new ToolError('Windows did not minimize that window')
      }
      return { data: { minimized: w.title } }
    }
  })

  defineTool({
    name: 'close_window',
    title: 'Close app window',
    group: 'Apps',
    description:
      'Closes an open window the normal way, like pressing its X button. The user is asked first, because there may be unsaved work.',
    asksFirst: 'always',
    input: which,
    label: ({ name }) => `Close ${name}`,
    prepare: ({ name }, { signal }) => findWindow(name, signal),
    approval: (w) => ({
      title: 'Close this window?',
      details: [
        { name: 'Window', value: w.title },
        { name: 'App', value: w.app },
        { name: 'Note', value: 'Unsaved work in it could be lost.' }
      ],
      confirm: 'Close it',
      danger: true
    }),
    async run(w, _args, { signal }) {
      if (!(await windows.call('close', { id: w.id }, signal))) {
        throw new ToolError(
          'The window is still open. The app may be asking the user about unsaved work.'
        )
      }
      return { data: { closed: w.title } }
    }
  })
}
