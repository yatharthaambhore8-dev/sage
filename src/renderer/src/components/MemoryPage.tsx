import { Pencil, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Memory } from '../../../shared/types'
import { call } from '../lib/api'
import { useSage } from '../state/store'
import { ConfirmDialog } from './Dialog'
import { PanelHeader } from './PanelHeader'

function Editor({ memory, onDone }: { memory: Memory | null; onDone(): void }) {
  const [text, setText] = useState(memory?.text ?? '')
  return (
    <form
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!text.trim()) return
        void call('memory:save', { id: memory?.id ?? null, text }).then(() => {
          setText('')
          onDone()
        })
      }}
    >
      <textarea
        aria-label={memory ? 'Edit memory' : 'New memory'}
        placeholder="Something Sage should remember"
        dir="auto"
        autoFocus={memory !== null}
        rows={2}
        maxLength={500}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="field resize-none"
      />
      <div className="mt-1.5 flex justify-end gap-2">
        {memory && (
          <button type="button" className="button-quiet" onClick={onDone}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={!text.trim()} className="button-main">
          {memory ? 'Save' : 'Add'}
        </button>
      </div>
    </form>
  )
}

export function MemoryPage() {
  const version = useSage((s) => s.memoryVersion)
  const [search, setSearch] = useState('')
  const [memories, setMemories] = useState<Memory[]>([])
  const [editing, setEditing] = useState<number | null>(null)
  const [removing, setRemoving] = useState<Memory | null>(null)

  useEffect(() => {
    let stale = false
    void call('memory:list', { search: search.trim() }).then((list) => {
      if (!stale) setMemories(list ?? [])
    })
    return () => {
      stale = true
    }
  }, [search, version])

  return (
    <>
      <PanelHeader title="Memory" />
      <p className="mt-1 px-1 text-[14px] text-muted">
        Saved on this PC and sent to Gemini with your messages, so Sage knows you. Passwords, OTPs,
        keys and bank details are never saved.
      </p>
      <Editor memory={null} onDone={() => undefined} />
      <div className="relative mt-3">
        <Search
          size={15}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
        />
        <input
          aria-label="Search memories"
          placeholder="Search memories"
          value={search}
          maxLength={200}
          onChange={(event) => setSearch(event.target.value)}
          className="field pl-9"
        />
      </div>
      {memories.length ? (
        <ul className="scroll -mr-2 mt-2 min-h-0 flex-1 pr-2">
          {memories.map((m) =>
            editing === m.id ? (
              <li key={m.id} className="border-b border-line pb-3">
                <Editor memory={m} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={m.id} className="flex items-start gap-1 border-b border-line py-2 pl-1">
                <p dir="auto" className="selectable min-w-0 flex-1 wrap-anywhere">
                  {m.text}
                </p>
                <button
                  type="button"
                  aria-label={`Edit: ${m.text}`}
                  onClick={() => setEditing(m.id)}
                  className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:text-text"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Delete: ${m.text}`}
                  onClick={() => setRemoving(m)}
                  className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:text-danger"
                >
                  <Trash2 size={14} />
                </button>
              </li>
            )
          )}
        </ul>
      ) : (
        <p className="mt-6 px-3 text-center text-muted">
          {search ? 'Nothing found.' : 'Nothing saved yet. Say “yaad rakhna…” or add one above.'}
        </p>
      )}
      {removing && (
        <ConfirmDialog
          title="Delete this memory?"
          body={removing.text}
          confirm="Delete"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            setRemoving(null)
            void call('memory:delete', { id: removing.id })
          }}
        />
      )}
    </>
  )
}
