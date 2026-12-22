import { useEffect, useState } from 'react'
import { call } from '../lib/api'
import { useSage } from '../state/store'
import { Dialog } from './Dialog'

/** Long enough that a key or click meant for something else cannot approve by accident. */
const SETTLE_MS = 600

export function ApprovalDialog() {
  const request = useSage((s) => s.approvals[0])
  const id = request?.id
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setReady(false)
    const timer = window.setTimeout(() => setReady(true), SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [id])

  if (!request) return null
  const answer = (allow: boolean): void => void call('approval:answer', { id: request.id, allow })

  return (
    <Dialog key={request.id} title={request.title} onCancel={() => answer(false)}>
      <p className="mt-1 text-muted">Sage needs your permission for this.</p>
      <dl className="scroll mt-4 min-h-0 rounded-[10px] border border-line bg-ink/55 px-3.5 py-1">
        {request.details.map(({ name, value }) => (
          <div key={name} className="border-b border-line py-2 last:border-0">
            <dt className="text-[13px] text-muted">{name}</dt>
            <dd className="selectable wrap-anywhere whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" autoFocus className="button-quiet" onClick={() => answer(false)}>
          Don't allow
        </button>
        <button
          type="button"
          disabled={!ready}
          className={`button-main ${request.danger ? 'bg-[#b4232a] text-white hover:bg-[#cf2d35]!' : ''}`}
          onClick={() => answer(true)}
        >
          {request.confirm}
        </button>
      </div>
    </Dialog>
  )
}
