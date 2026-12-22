import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import type { ApprovalRequest } from '../../shared/types'
import { emit } from '../bus'
import { abortError } from '../errors'

const WAIT_MS = 120_000
const open = new Map<string, (allow: boolean) => void>()

/** Shows the approval popup. No answer within two minutes counts as no. */
export function askApproval(
  request: Omit<ApprovalRequest, 'id'>,
  signal: AbortSignal
): Promise<boolean> {
  if (signal.aborted) return Promise.reject(abortError())
  const id = randomUUID()
  return new Promise((resolve, reject) => {
    const close = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      open.delete(id)
      emit({ type: 'approval-closed', id })
    }
    const onAbort = (): void => {
      close()
      reject(abortError())
    }
    const answer = (allow: boolean): void => {
      close()
      resolve(allow)
    }
    const timer = setTimeout(() => answer(false), WAIT_MS)
    signal.addEventListener('abort', onAbort, { once: true })
    open.set(id, answer)
    emit({ type: 'approval', request: { ...request, id } })
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (!win.isVisible()) win.show()
      if (win.isMinimized()) win.restore()
      win.focus()
      win.flashFrame(!win.isFocused())
    }
  })
}

export function answerApproval(id: string, allow: boolean): void {
  open.get(id)?.(allow)
}
