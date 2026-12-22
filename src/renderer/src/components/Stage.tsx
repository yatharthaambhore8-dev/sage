import { AnimatePresence, motion } from 'framer-motion'
import { CircleAlert, Info, X } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Character } from '../character/Character'
import { dismissNotice, selectState, useSage, type SageState } from '../state/store'
import { Indicators } from './Indicators'

// The whole switch is left out of release builds.
const StatePreview = import.meta.env.DEV ? lazy(() => import('../dev/StatePreview')) : null

const TITLE: Record<SageState, string> = {
  idle: 'Resting',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  error: 'Something went wrong'
}

/** The end of the text matters most while it is being written. */
const MAX_SUBTITLE = 170
function subtitle(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > MAX_SUBTITLE ? `${line.slice(0, MAX_SUBTITLE).replace(/\s\S*$/, '')}…` : line
}

function useDetail(state: SageState): string {
  const s = useSage()
  const last = s.messages.at(-1)
  if (s.preview) return 'Animation preview only.'
  if (state === 'error') return 'See the message above.'
  if (state === 'speaking') {
    return subtitle(s.partial || (last?.role === 'sage' ? last.text : ''))
  }
  if (state === 'thinking') {
    const tool = s.activity.find((a) => a.status === 'running')
    if (s.approvals.length) return 'Waiting for your permission.'
    if (tool) return tool.label
    return subtitle(s.partial || (last?.role === 'user' ? `“${last.text}”` : ''))
  }
  if (s.mic === 'starting') return 'Turning on the microphone…'
  if (s.mic === 'on') {
    if (!s.hasKey) return 'Your mic works. Add a Gemini key in Settings to talk.'
    return s.hearing ? 'I can hear you…' : 'Go ahead, speak.'
  }
  if (!s.hasKey) return 'Add your free Gemini key in Settings to begin.'
  return `Press the mic or ${s.settings.talkHotkey.replace('Control', 'Ctrl').replaceAll('+', ' + ')} and speak.`
}

function Status() {
  const state = useSage(selectState)
  const detail = useDetail(state)
  return (
    <div role="status" className="absolute inset-x-6 bottom-5 text-center">
      <p className="text-[22px] leading-tight font-medium">{TITLE[state]}</p>
      <p dir="auto" className="mx-auto mt-0.5 line-clamp-3 max-w-[620px] text-[15px] text-text/80">
        {detail}
      </p>
    </div>
  )
}

function NoticeCard() {
  const notice = useSage((s) => s.notice)
  return (
    <div className="pointer-events-none absolute inset-x-4 bottom-[104px] z-10 flex justify-center">
      <AnimatePresence mode="wait">
        {notice && (
          <motion.div
            key={notice.id}
            role={notice.tone === 'error' ? 'alert' : 'status'}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2 }}
            className={`pointer-events-auto flex max-w-[420px] items-start gap-3 rounded-[12px] border bg-[#0c181d]/95 py-3 pr-2 pl-3.5 ${
              notice.tone === 'error' ? 'border-danger/45' : 'border-accent/35'
            }`}
          >
            {notice.tone === 'error' ? (
              <CircleAlert size={18} className="mt-0.5 shrink-0 text-danger" />
            ) : (
              <Info size={18} className="mt-0.5 shrink-0 text-accent" />
            )}
            <div>
              <p className="font-medium">{notice.title}</p>
              <p className="text-[14px] text-muted">{notice.body}</p>
            </div>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={dismissNotice}
              className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:text-text"
            >
              <X size={15} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export function Stage() {
  const state = useSage(selectState)
  return (
    <section
      aria-label="Sage"
      className="relative min-h-0 flex-1 overflow-hidden rounded-[22px] border border-line"
    >
      <Character state={state} />
      <Status />
      {StatePreview && (
        <Suspense>
          <StatePreview />
        </Suspense>
      )}
      <Indicators />
      <NoticeCard />
    </section>
  )
}
