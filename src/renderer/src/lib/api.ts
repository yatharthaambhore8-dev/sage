import type { CommandArgs, CommandName, CommandResult } from '../../../shared/ipc'

/** Asks the main process to do something. Problems arrive separately as notices. */
export async function call<K extends CommandName>(
  name: K,
  ...args: CommandArgs<K>
): Promise<CommandResult<K> | undefined> {
  try {
    return await window.sage.call(name, ...args)
  } catch {
    return undefined
  }
}
