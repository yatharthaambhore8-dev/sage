import { screen } from 'electron'
import { z } from 'zod'
import { findWindow, runsCommands } from './apps'
import { defineTool, ToolError } from './registry'
import { getLastCapture } from './screen'
import { windows, type WindowInfo } from './windows'

const KEYS: Record<string, number> = {
  ctrl: 0x11,
  control: 0x11,
  shift: 0x10,
  alt: 0x12,
  enter: 0x0d,
  return: 0x0d,
  tab: 0x09,
  esc: 0x1b,
  escape: 0x1b,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  up: 0x26,
  down: 0x28,
  left: 0x25,
  right: 0x27,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22
}
for (let i = 1; i <= 12; i++) KEYS[`f${i}`] = 0x6f + i
for (const c of 'abcdefghijklmnopqrstuvwxyz0123456789') KEYS[c] = c.toUpperCase().charCodeAt(0)

/** Keys that only move around, copy, undo or refresh. Everything else is asked about first. */
const HARMLESS =
  /^((ctrl\+)?(up|down|left|right|home|end|pageup|pagedown)|(shift\+)?tab|esc|escape|ctrl\+[actzf]|ctrl\+(shift\+)?tab|alt\+(left|right)|f5|f11)$/

const target = z
  .string()
  .min(1)
  .max(120)
  .describe('App or window title that should receive it. It is brought to the front first.')

async function focus(w: WindowInfo, signal: AbortSignal): Promise<void> {
  if (!(await windows.call('focus', { id: w.id }, signal))) {
    throw new ToolError(`Could not bring ${w.title} to the front, so nothing was typed or clicked`)
  }
  await new Promise((r) => setTimeout(r, 200))
}

const ENTER_NOTE = { name: 'Note', value: 'Enter may send a message or submit a form.' }

export function registerInputTools(): void {
  defineTool({
    name: 'type_text',
    title: 'Type text',
    group: 'Mouse and keyboard',
    description:
      'Types text into an open window at its cursor. Never use it for passwords, OTPs, card or bank details. A line break counts as pressing Enter.',
    asksFirst: 'sometimes',
    timeoutMs: 60_000,
    input: z.object({ window: target, text: z.string().min(1).max(5000) }),
    label: ({ window }) => `Type into ${window}`,
    prepare: ({ window }, { signal }) => findWindow(window, signal),
    approval(w, { text }) {
      const commands = runsCommands(w.app) || runsCommands(w.title)
      if (!commands && !/[\r\n]/.test(text)) return null
      return {
        title: commands
          ? 'Type into a program that can run commands?'
          : 'Type this and press Enter?',
        details: [
          { name: 'Window', value: w.title },
          { name: 'Text', value: text },
          ...(commands ? [] : [ENTER_NOTE])
        ],
        confirm: 'Type it',
        danger: commands
      }
    },
    async run(w, { text }, { signal }) {
      await focus(w, signal)
      const box = await windows.call('focused', undefined, signal)
      if (box.isPassword) {
        throw new ToolError('That is a password box. Sage never types passwords.')
      }
      if (!(await windows.call('type', { id: w.id, text }, signal))) {
        throw new ToolError('Another window came to the front, so typing stopped part way')
      }
      return { data: { typed_characters: text.length, into: w.title } }
    }
  })

  defineTool({
    name: 'press_keys',
    title: 'Press keys',
    group: 'Mouse and keyboard',
    description: 'Presses a key or shortcut in an open window, such as ctrl+c, f5 or enter.',
    asksFirst: 'sometimes',
    input: z.object({
      window: target,
      keys: z.string().min(1).max(40).describe('Keys joined with +, such as ctrl+shift+t')
    }),
    label: ({ keys }) => `Press ${keys}`,
    async prepare({ window, keys }, { signal }) {
      const names = keys.toLowerCase().replaceAll(' ', '').split('+')
      if (names.includes('win')) {
        throw new ToolError('Windows key shortcuts are not allowed. Use the other tools instead.')
      }
      const codes = names.map((k) => KEYS[k])
      if (codes.some((c) => c === undefined)) throw new ToolError(`Unknown key in "${keys}"`)
      return {
        w: await findWindow(window, signal),
        codes: codes as number[],
        combo: names.join('+')
      }
    },
    approval({ w, combo }) {
      const commands = runsCommands(w.app) || runsCommands(w.title)
      if (HARMLESS.test(combo) && !commands) return null
      return {
        title: 'Press these keys?',
        details: [
          { name: 'Keys', value: combo },
          { name: 'Window', value: w.title },
          ...(/enter|return/.test(combo) ? [ENTER_NOTE] : [])
        ],
        confirm: 'Press them',
        danger: commands
      }
    },
    async run({ w, codes, combo }, _args, { signal }) {
      await focus(w, signal)
      await windows.call('press', { keys: codes }, signal)
      return { data: { pressed: combo, window: w.title } }
    }
  })

  defineTool({
    name: 'click_screen',
    title: 'Mouse click',
    group: 'Mouse and keyboard',
    description:
      'Clicks a point seen in the latest look_at_screen picture. The user is asked first. Never click anything that pays or buys.',
    asksFirst: 'always',
    input: z.object({
      x: z.number().int().min(0).max(1000).describe('From the left edge of the picture, 0 to 1000'),
      y: z.number().int().min(0).max(1000).describe('From the top edge of the picture, 0 to 1000'),
      what: z
        .string()
        .min(1)
        .max(150)
        .describe('What is being clicked, such as: the Save button in Notepad'),
      button: z.enum(['left', 'right']).default('left'),
      double: z.boolean().default(false)
    }),
    label: ({ what }) => `Click ${what}`,
    prepare() {
      const capture = getLastCapture()
      if (!capture) {
        return Promise.reject(
          new ToolError('Use look_at_screen first, so the click lands in the right place')
        )
      }
      return Promise.resolve(capture)
    },
    approval: (_capture, { what, double, button, x, y }) => ({
      title: 'Click here?',
      details: [
        { name: 'Sage says it is', value: what },
        { name: 'Place', value: `${x / 10}% from the left, ${y / 10}% from the top` },
        { name: 'Click', value: `${double ? 'Double ' : ''}${button} click` }
      ],
      confirm: 'Click',
      danger: false
    }),
    async run({ bounds, window }, { x, y, button, double }, { signal }) {
      const point = screen.dipToScreenPoint({
        x: Math.round(bounds.x + (bounds.width * x) / 1000),
        y: Math.round(bounds.y + (bounds.height * y) / 1000)
      })
      // The approval popup brought Sage to the front. Give the other window its place back.
      if (window) await focus(window, signal)
      await windows.call('click', { ...point, button, times: double ? 2 : 1 }, signal)
      return { data: { clicked: true, note: 'Use look_at_screen to see what happened' } }
    }
  })

  defineTool({
    name: 'scroll_window',
    title: 'Scroll',
    group: 'Mouse and keyboard',
    description: 'Scrolls an open window up or down.',
    input: z.object({
      window: target,
      direction: z.enum(['up', 'down']),
      steps: z.number().int().min(1).max(30).default(5)
    }),
    label: ({ direction }) => `Scroll ${direction}`,
    prepare: ({ window }, { signal }) => findWindow(window, signal),
    async run(w, { direction, steps }, { signal }) {
      await focus(w, signal)
      await windows.call(
        'scroll',
        { id: w.id, amount: direction === 'up' ? steps : -steps },
        signal
      )
      return { data: { scrolled: direction, window: w.title } }
    }
  })
}
