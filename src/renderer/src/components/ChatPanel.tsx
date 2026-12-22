import { History, MessageSquarePlus, Search, SendHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Conversation } from '../../../shared/types'
import { player } from '../audio/player'
import { call } from '../lib/api'
import { useSage } from '../state/store'
import { ConfirmDialog } from './Dialog'
import { IconButton } from './IconButton'
import { PanelHeader } from './PanelHeader'

function when(time: number): string {
  const date = new Date(time)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

function ConversationList({ search, onOpen }: { search: string; onOpen(): void }) {
  const current = useSage((s) => s.conversationId)
  const [found, setFound] = useState<Conversation[] | null>(null)
  const [removing, setRemoving] = useState<Conversation | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let stale = false
    void call('chat:list', { search }).then((list) => {
      if (!stale) setFound(list ?? [])
    })
    return () => {
      stale = true
    }
  }, [search, current, version])

  if (!found) return <div className="flex-1" />
  if (!found.length) {
    return (
      <div className="flex flex-1 flex-col justify-center px-3 text-center">
        <p className="font-medium">{search ? 'Nothing found' : 'No conversations yet'}</p>
        <p className="mt-1 text-[14px] text-muted">
          {search ? 'Try another word.' : 'Your chats with Sage will be saved here, on this PC.'}
        </p>
      </div>
    )
  }
  return (
    <ul className="scroll -mx-1 mt-2 min-h-0 flex-1 px-1">
      {found.map((c) => (
        <li key={c.id} className="group flex items-center">
          <button
            type="button"
            onClick={() => {
              void call('chat:open', { id: c.id })
              onOpen()
            }}
            className={`min-w-0 flex-1 rounded-[10px] px-2.5 py-1.5 text-left hover:bg-accent/8 ${
              c.id === current ? 'bg-accent/10' : ''
            }`}
          >
            <span className="block truncate text-[15px]">{c.title}</span>
            <span className="text-[13px] text-muted">{when(c.updatedAt)}</span>
          </button>
          <button
            type="button"
            aria-label={`Delete ${c.title}`}
            onClick={() => setRemoving(c)}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted opacity-0 group-hover:opacity-100 hover:text-danger focus-visible:opacity-100"
          >
            <Trash2 size={15} />
          </button>
        </li>
      ))}
      {removing && (
        <ConfirmDialog
          title="Delete this conversation?"
          body={`"${removing.title}" will be removed from this PC. This can't be undone.`}
          confirm="Delete"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            setRemoving(null)
            void call('chat:delete', { id: removing.id }).then(() => setVersion((v) => v + 1))
          }}
        />
      )}
    </ul>
  )
}

function Messages() {
  const messages = useSage((s) => s.messages)
  const partial = useSage((s) => s.partial)
  const thinking = useSage((s) => s.thinking)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' })
  }, [messages, partial, thinking])

  if (!messages.length && !partial) {
    return (
      <div className="flex flex-1 flex-col justify-center px-3 text-center">
        <p className="font-medium">Say or type something</p>
        <p className="mt-1 text-[14px] text-muted">
          For example: “Chrome kholo”, “volume 40 karo” or “meri screen par kya hai?”
        </p>
      </div>
    )
  }
  return (
    <div className="scroll selectable -mr-2 mt-3 min-h-0 flex-1 space-y-3 pr-2" role="log">
      {messages.map((m) => (
        <div key={m.id} dir="auto" className={m.role === 'user' ? 'pl-7' : 'pr-3'}>
          <p
            className={`wrap-anywhere whitespace-pre-wrap ${
              m.role === 'user' ? 'rounded-[12px] bg-accent/11 px-3 py-1.5' : 'px-1'
            }`}
          >
            <span className="sr-only">{m.role === 'user' ? 'You: ' : 'Sage: '}</span>
            {m.text}
          </p>
        </div>
      ))}
      {partial && (
        <p dir="auto" className="wrap-anywhere px-1 pr-3 whitespace-pre-wrap">
          {partial}
        </p>
      )}
      {thinking && !partial && <p className="px-1 text-muted">Thinking…</p>}
      <div ref={end} />
    </div>
  )
}

function Composer() {
  const [text, setText] = useState('')
  const hasKey = useSage((s) => s.hasKey)
  const send = (): void => {
    const trimmed = text.trim()
    if (!trimmed) return
    player.measureFrom(null)
    void call('chat:send', { text: trimmed })
    // Without a key nothing was sent, so keep what was typed.
    if (hasKey) setText('')
  }
  return (
    <form
      className="relative mt-3 shrink-0"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <textarea
        aria-label="Message Sage"
        placeholder="Message Sage"
        dir="auto"
        rows={1}
        maxLength={8000}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            send()
          }
        }}
        className="field scroll block max-h-32 min-h-[40px] resize-none pr-11 [field-sizing:content]"
      />
      <button
        type="submit"
        aria-label="Send"
        disabled={!text.trim()}
        className="absolute right-1 bottom-1 grid size-8 place-items-center rounded-md text-accent enabled:hover:text-glow disabled:text-muted/55"
      >
        <SendHorizontal size={17} />
      </button>
    </form>
  )
}

export function ChatPanel() {
  const [listing, setListing] = useState(false)
  const [search, setSearch] = useState('')
  const [clearing, setClearing] = useState(false)
  const browsing = listing || search !== ''
  const showChat = (): void => {
    setListing(false)
    setSearch('')
  }

  return (
    <>
      <PanelHeader title="Conversation history" />
      <div className="mt-2 flex items-center">
        <div className="relative mr-1 min-w-0 flex-1">
          <Search
            size={15}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
          />
          <input
            aria-label="Search conversations"
            placeholder="Search"
            value={search}
            maxLength={200}
            onChange={(event) => setSearch(event.target.value)}
            className="field pl-9"
          />
        </div>
        <IconButton
          icon={History}
          name={browsing ? 'Back to chat' : 'All conversations'}
          active={browsing}
          onClick={() => (browsing ? showChat() : setListing(true))}
        />
        <IconButton
          icon={MessageSquarePlus}
          name="New chat"
          onClick={() => {
            void call('chat:new')
            showChat()
          }}
        />
        <IconButton
          icon={Trash2}
          name="Clear history"
          hint="below-end"
          onClick={() => setClearing(true)}
        />
      </div>
      {browsing ? <ConversationList search={search.trim()} onOpen={showChat} /> : <Messages />}
      <Composer />
      {clearing && (
        <ConfirmDialog
          title="Clear all conversations?"
          body="Every saved chat will be removed from this PC. This can't be undone. Memories stay."
          confirm="Clear all"
          onCancel={() => setClearing(false)}
          onConfirm={() => {
            setClearing(false)
            void call('chat:clear')
            showChat()
          }}
        />
      )}
    </>
  )
}
