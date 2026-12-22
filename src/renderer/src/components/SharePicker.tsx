import { useEffect, useState } from 'react'
import type { CommandResult } from '../../../shared/ipc'
import { call } from '../lib/api'
import { showError, useSage } from '../state/store'
import { Dialog } from './Dialog'

type Source = CommandResult<'share:sources'>[number] & { url: string }

export function toggleSharing(): void {
  if (useSage.getState().sharing) void call('share:stop')
  else useSage.setState({ picking: true })
}

const close = (): void => useSage.setState({ picking: false })

function Picker() {
  const [sources, setSources] = useState<Source[] | null>(null)

  useEffect(() => {
    let urls: string[] = []
    let gone = false
    void call('share:sources').then((found) => {
      if (gone) return
      const next = (found ?? []).map((s) => ({
        ...s,
        url: URL.createObjectURL(new Blob([s.thumbnail as BlobPart], { type: 'image/jpeg' }))
      }))
      urls = next.map((s) => s.url)
      setSources(next)
    })
    return () => {
      gone = true
      urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [])

  const share = async (id: string): Promise<void> => {
    close()
    if (!(await call('share:start', { id }))) {
      showError('That window is gone', 'Open it again, then share it.')
    }
  }

  return (
    <Dialog title="Share with Sage" onCancel={close} wide>
      <p className="mt-1 text-muted">
        While sharing is on, each message you send includes one picture of this screen or window. It
        goes to Google Gemini.
      </p>
      <ul className="scroll mt-4 grid min-h-[140px] grid-cols-3 gap-3 p-0.5">
        {sources?.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => void share(s.id)}
              className="w-full rounded-[10px] border border-line p-1.5 text-left hover:border-accent"
            >
              <img
                src={s.url}
                alt=""
                className="aspect-video w-full rounded-md bg-ink object-contain"
              />
              <span className="mt-1 block truncate px-1 text-[14px]">{s.name}</span>
            </button>
          </li>
        ))}
        {!sources && <li className="col-span-3 self-center text-center text-muted">Looking…</li>}
      </ul>
      <div className="mt-4 flex justify-end">
        <button type="button" className="button-quiet" onClick={close}>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}

export const SharePicker = () => (useSage((s) => s.picking) ? <Picker /> : null)
