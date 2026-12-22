import { BrowserWindow, dialog, ipcMain } from 'electron'
import { COMMANDS, type CommandInput, type CommandName, type CommandResult } from '../shared/ipc'
import type { Snapshot } from '../shared/types'
import { assistant } from './assistant'
import { emit } from './bus'
import { activityLog, conversations, memories } from './db'
import { FriendlyError } from './errors'
import { GeminiError } from './ai/gemini'
import { hasApiKey, saveApiKey } from './secrets'
import { isTrustedUrl } from './security'
import { getSettings } from './settings'
import { answerApproval } from './tools/approvals'
import { looksSecret } from './tools/personal'
import { toolInfo } from './tools/registry'
import {
  listSources,
  receiveCameraFrame,
  setCameraOn,
  sharingName,
  startSharing,
  stopSharing
} from './tools/screen'
import { voiceService } from './voice/chatterbox'

export interface AppActions {
  stopEverything(): void
  applySettings(patch: CommandInput<'settings:update'>): void
  hotkeyProblems(): string[]
  version: string
}

type Handlers = {
  [K in CommandName]: (
    input: CommandInput<K>,
    win: BrowserWindow
  ) => CommandResult<K> | Promise<CommandResult<K>>
}

export function registerIpc(actions: AppActions): void {
  const needProvider = () => {
    const provider = assistant.getProvider()
    if (!provider) throw new FriendlyError('No Gemini key yet', 'Paste your key first.')
    return provider
  }

  const handlers: Handlers = {
    'window:minimize': (_i, win) => win.minimize(),
    'window:toggle-maximize': (_i, win) => (win.isMaximized() ? win.unmaximize() : win.maximize()),
    'window:close': (_i, win) => win.close(),
    'window:is-maximized': (_i, win) => win.isMaximized(),

    'app:snapshot': (): Snapshot => ({
      version: actions.version,
      settings: { ...getSettings() },
      hasKey: hasApiKey(),
      connection: assistant.connection,
      voice: voiceService.status,
      tools: toolInfo(),
      activity: activityLog.recent(),
      conversationId: assistant.conversationId,
      messages: assistant.history(),
      hotkeyProblems: actions.hotkeyProblems(),
      sharing: sharingName()
    }),
    'app:stop': () => actions.stopEverything(),

    // Turns report their own problems as events, so these do not wait for the answer.
    'chat:send': ({ text }) => void assistant.send({ text }),
    'chat:voice': ({ wav }) => void assistant.send({ wav }),
    'chat:warm': () => {
      assistant.getProvider()?.warm()
      void voiceService.makeRoom()
    },
    'chat:interrupt': () => assistant.cancel(),
    'chat:new': () => assistant.open(null),
    'chat:open': ({ id }) => assistant.open(id),
    'chat:list': ({ search }) => conversations.list(search),
    'chat:delete': ({ id }) => {
      conversations.delete(id)
      if (assistant.conversationId === id) assistant.open(null)
    },
    'chat:clear': () => {
      conversations.clear()
      assistant.open(null)
    },

    'share:sources': () => listSources(),
    'share:start': ({ id }) => startSharing(id),
    'share:stop': () => stopSharing(),
    'camera:state': ({ on }) => setCameraOn(on),
    'camera:frame': ({ id, jpeg }) => receiveCameraFrame(id, jpeg),

    'approval:answer': ({ id, allow }) => answerApproval(id, allow),

    'memory:list': ({ search }) => memories.list(search),
    'memory:save': ({ id, text }) => {
      if (looksSecret(text)) {
        throw new FriendlyError(
          'Sage does not store secrets',
          'Passwords, OTPs, keys, ID and bank details are never saved.'
        )
      }
      if (id === null) memories.add(text)
      else memories.update(id, text)
      emit({ type: 'memories' })
    },
    'memory:delete': ({ id }) => {
      memories.delete(id)
      emit({ type: 'memories' })
    },

    'settings:update': (patch) => actions.applySettings(patch),
    'settings:set-key': ({ key }) => {
      assistant.cancel()
      saveApiKey(key)
      assistant.useSavedKey()
    },
    'settings:test-key': async () => {
      try {
        await needProvider().test()
        assistant.setConnection('ready')
        return { ok: true, message: 'The key works.' }
      } catch (error) {
        if (error instanceof GeminiError) assistant.setConnection(error.problem)
        const e = error instanceof FriendlyError ? error : null
        return { ok: false, message: e ? `${e.title}. ${e.body}` : 'The test failed. Try again.' }
      }
    },
    'settings:models': () => needProvider().models(),

    'voice:install': () => voiceService.install(),
    'voice:cancel-install': () => voiceService.cancelInstall(),
    'voice:preview': () => {
      assistant.cancel()
      assistant.speaker.say(0, 'हाँ, मैं सेज हूँ।', 'hi')
      assistant.speaker.say(0, 'बोल, आज क्या करना है?', 'hi')
      assistant.speaker.end(0)
    },
    'voice:replace-reference': async (_i, win) => {
      const picked = await dialog.showOpenDialog(win, {
        title: 'Choose a voice clip',
        properties: ['openFile'],
        filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'flac', 'ogg'] }]
      })
      const file = picked.filePaths[0]
      if (picked.canceled || !file) return false
      await voiceService.replaceReference(file)
      return true
    },
    'activity:clear': () => activityLog.clear()
  }

  ipcMain.handle('sage:call', async (event, name: unknown, input: unknown) => {
    const frame = event.senderFrame
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!frame || frame.parent || !win || !isTrustedUrl(frame.url)) throw new Error('Refused')
    if (typeof name !== 'string' || !Object.hasOwn(COMMANDS, name)) throw new Error('Refused')
    const parsed = COMMANDS[name as CommandName].safeParse(input)
    if (!parsed.success) throw new Error('Refused')
    try {
      const run = handlers[name as CommandName] as (i: unknown, w: BrowserWindow) => unknown
      return await run(parsed.data, win)
    } catch (error) {
      // Friendly errors are shown as notices. Details of other errors stay in the main process.
      const e =
        error instanceof FriendlyError
          ? error
          : new FriendlyError('That did not work', 'Try again, or restart Sage.')
      emit({ type: 'notice', tone: 'error', title: e.title, body: e.body })
      throw new Error('Failed')
    }
  })
}
