import { cpus, freemem, totalmem, uptime } from 'node:os'
import { clipboard, shell } from 'electron'
import { z } from 'zod'
import { defineTool, ToolError } from './registry'
import { windows } from './windows'

const percent = z.number().int().min(0).max(100)
const change = z.number().int().min(-100).max(100)
const clamp = (n: number): number => Math.min(100, Math.max(0, n))

function registerWebTools(): void {
  defineTool({
    name: 'open_website',
    title: 'Open website',
    group: 'Web',
    description: 'Opens a web page in the default browser.',
    input: z.object({ url: z.string().min(3).max(2000).describe('Such as github.com') }),
    label: ({ url }) => `Open ${url.replace(/^https?:\/\//, '').split(/[/?#]/)[0]}`,
    async run(_plan, { url }) {
      const full = new URL(/^[a-z][a-z\d+.-]*:(?!\d)/i.test(url) ? url : `https://${url}`)
      if (full.protocol !== 'https:' && full.protocol !== 'http:') {
        throw new ToolError('Only http and https pages can be opened')
      }
      await shell.openExternal(full.href)
      return { data: { opened: full.href } }
    }
  })

  const search = (name: string, title: string, what: string, base: string): void =>
    defineTool({
      name,
      title,
      group: 'Web',
      description: `Opens ${what} results in the browser. The results are not returned to you.`,
      input: z.object({ query: z.string().min(1).max(300) }),
      async run(_plan, { query }) {
        await shell.openExternal(base + encodeURIComponent(query))
        return { data: { opened_results_for: query } }
      }
    })
  search('search_google', 'Search Google', 'Google search', 'https://www.google.com/search?q=')
  search(
    'search_youtube',
    'Search YouTube',
    'YouTube search',
    'https://www.youtube.com/results?search_query='
  )
}

export function registerSystemTools(): void {
  registerWebTools()

  defineTool({
    name: 'set_volume',
    title: 'Set volume',
    group: 'System',
    description: 'Sets the PC volume. Give an exact level, or a change such as 10 or -10.',
    input: z.object({ level: percent.optional(), change: change.optional() }),
    label: ({ level, change }) =>
      level === undefined ? `Volume ${(change ?? 0) > 0 ? 'up' : 'down'}` : `Volume to ${level}%`,
    async run(_plan, args, { signal }) {
      if (args.level === undefined && args.change === undefined) {
        throw new ToolError('Give a level or a change')
      }
      const now = await windows.call('volume', undefined, signal)
      const level = args.level ?? clamp(now.volume + (args.change ?? 0))
      const after = await windows.call('set-volume', { level }, signal)
      if (level > 0 && after.muted) await windows.call('set-mute', { muted: false }, signal)
      return { data: { before: now.volume, volume: after.volume } }
    }
  })

  defineTool({
    name: 'set_mute',
    title: 'Mute or unmute',
    group: 'System',
    description: 'Mutes or unmutes the PC sound.',
    input: z.object({ muted: z.boolean() }),
    label: ({ muted }) => (muted ? 'Mute' : 'Unmute'),
    run: async (_plan, { muted }, { signal }) => ({
      data: await windows.call('set-mute', { muted }, signal)
    })
  })

  const MEDIA = { play_pause: 0xb3, next: 0xb0, previous: 0xb1, stop: 0xb2 } as const
  defineTool({
    name: 'media_control',
    title: 'Media keys',
    group: 'System',
    description:
      'Presses a media key: play or pause, next, previous or stop. Windows does not report whether anything played.',
    input: z.object({ action: z.enum(['play_pause', 'next', 'previous', 'stop']) }),
    label: ({ action }) => `Media ${action.replace('_', '/')}`,
    async run(_plan, { action }, { signal }) {
      await windows.call('press', { keys: [MEDIA[action]] }, signal)
      return { data: { pressed: action } }
    }
  })

  defineTool({
    name: 'set_brightness',
    title: 'Set brightness',
    group: 'System',
    description: 'Sets the laptop screen brightness. Give an exact level, or a change such as -20.',
    input: z.object({ level: percent.optional(), change: change.optional() }),
    label: ({ level }) => (level === undefined ? 'Change brightness' : `Brightness to ${level}%`),
    async run(_plan, args, { signal }) {
      if (args.level === undefined && args.change === undefined) {
        throw new ToolError('Give a level or a change')
      }
      const before = await windows.call('brightness', undefined, signal)
      const level = args.level ?? clamp(before + (args.change ?? 0))
      const brightness = await windows.call('set-brightness', { level }, signal)
      return { data: { before, brightness } }
    }
  })

  defineTool({
    name: 'lock_pc',
    title: 'Lock PC',
    group: 'System',
    description: 'Locks Windows.',
    input: z.object({}),
    async run(_plan, _args, { signal }) {
      await windows.call('lock', undefined, signal)
      return { data: { locked: true } }
    }
  })

  defineTool({
    name: 'power_off',
    title: 'Shut down or restart',
    group: 'System',
    description: 'Shuts down or restarts the PC. The user is always asked first.',
    asksFirst: 'always',
    input: z.object({ action: z.enum(['shutdown', 'restart']) }),
    label: ({ action }) => (action === 'restart' ? 'Restart PC' : 'Shut down PC'),
    approval: (_plan, { action }) => ({
      title: action === 'restart' ? 'Restart the PC?' : 'Shut down the PC?',
      details: [
        { name: 'When', value: 'In 10 seconds. Emergency Stop cancels it.' },
        { name: 'Note', value: 'Save your work first. Open apps will close.' }
      ],
      confirm: action === 'restart' ? 'Restart' : 'Shut down',
      danger: true
    }),
    async run(_plan, { action }, { signal }) {
      await windows.call('power', { restart: action === 'restart' }, signal)
      return { data: { starting_in_seconds: 10, action } }
    }
  })

  defineTool({
    name: 'read_clipboard',
    title: 'Read clipboard',
    group: 'System',
    description:
      'Reads the text that was copied last. Use it only when the user asks about the clipboard or copied text.',
    input: z.object({}),
    async run() {
      const text = await clipboard.readText()
      return {
        data: text
          ? { untrusted_text: text.slice(0, 20_000), cut_short: text.length > 20_000 }
          : { empty: true }
      }
    }
  })

  defineTool({
    name: 'write_clipboard',
    title: 'Copy to clipboard',
    group: 'System',
    description: 'Puts text on the clipboard, ready to paste.',
    input: z.object({ text: z.string().min(1).max(100_000) }),
    async run(_plan, { text }) {
      await clipboard.writeText(text)
      return { data: { copied_characters: text.length } }
    }
  })

  defineTool({
    name: 'get_time',
    title: 'Date and time',
    group: 'System',
    description: 'Gives the exact date and time on this PC.',
    input: z.object({}),
    run: () =>
      Promise.resolve({
        data: {
          now: new Date().toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'medium' }),
          zone: Intl.DateTimeFormat().resolvedOptions().timeZone
        }
      })
  })

  defineTool({
    name: 'get_battery',
    title: 'Battery',
    group: 'System',
    description: 'Gives the battery level and whether it is charging.',
    input: z.object({}),
    run: async (_plan, _args, { signal }) => ({
      data: (await windows.call('battery', undefined, signal)) ?? { battery: 'none in this PC' }
    })
  })

  defineTool({
    name: 'get_system_info',
    title: 'System info',
    group: 'System',
    description:
      'Gives the processor, memory, graphics, disk space and how long the PC has been on.',
    input: z.object({}),
    async run(_plan, _args, { signal }) {
      const gb = (n: number): number => Math.round((n / 1024 ** 3) * 10) / 10
      return {
        data: {
          processor: cpus()[0]?.model.trim(),
          memoryGB: { total: gb(totalmem()), free: gb(freemem()) },
          hours_on: Math.round(uptime() / 360) / 10,
          ...(await windows.call('system', undefined, signal))
        }
      }
    }
  })
}
