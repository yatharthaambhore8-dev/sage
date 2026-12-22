import { OctagonX } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ease, useFrame } from '../audio/frame'
import { emergencyStop } from '../audio/microphone'
import type { Activity, VoiceStatus } from '../../../shared/types'
import { call } from '../lib/api'
import { useSage } from '../state/store'
import { CONNECTION } from './Sidebar'

function SessionTimer() {
  // Counts from when the window opened, so it survives hot reloads.
  const read = (): number => Math.floor(performance.now() / 1000)
  const [seconds, setSeconds] = useState(read)
  useEffect(() => {
    const id = window.setInterval(() => setSeconds(read()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const pad = (n: number): string => String(n).padStart(2, '0')
  return (
    <span className="tabular-nums">
      {pad(Math.floor(seconds / 3600))}:{pad(Math.floor(seconds / 60) % 60)}:{pad(seconds % 60)}
    </span>
  )
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px] text-[14px]">
      <dt className="text-muted">{name}</dt>
      <dd className="truncate">{children}</dd>
    </div>
  )
}

function Tile({ name, value, note }: { name: string; value: ReactNode; note: string }) {
  return (
    <div className="min-w-0 bg-panel px-3 py-2">
      <p className="label">{name}</p>
      <p className="truncate text-[15px] leading-tight font-medium">{value}</p>
      <p className="truncate text-[13px] leading-tight text-muted">{note}</p>
    </div>
  )
}

function MicLevel() {
  const mic = useSage((s) => s.mic)
  const preview = useSage((s) => s.preview)
  const fill = useRef<HTMLDivElement>(null)
  const level = useRef(0)

  useFrame((frame) => {
    // The meter only ever shows the real microphone, never Sage's voice or the preview signal.
    const target = useSage.getState().mic === 'on' ? frame.level : 0
    level.current = ease(level.current, target, target > level.current ? 24 : 8, frame.dt)
    if (fill.current) fill.current.style.transform = `scaleX(${level.current.toFixed(3)})`
  })

  return (
    <section aria-label="Microphone level">
      <div className="flex items-baseline justify-between">
        <h3 className="label">Mic input</h3>
        <span className="text-[13px] text-muted">
          {mic === 'on' ? 'On' : preview ? 'Off during preview' : 'Off'}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-accent/12">
        <div ref={fill} className="h-full origin-left scale-x-0 rounded-full bg-accent" />
      </div>
    </section>
  )
}

const STATUS_TONE: Record<Activity['status'], string> = {
  running: 'text-warning',
  done: 'text-success',
  failed: 'text-danger'
}

function RecentActivity() {
  const activity = useSage((s) => s.activity)
  return (
    <section aria-label="Recent activity" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-baseline justify-between">
        <h3 className="label">Recent activity</h3>
        {activity.length > 0 && (
          <button
            type="button"
            className="text-[13px] text-muted hover:text-text"
            onClick={() =>
              void call('activity:clear').then(() =>
                useSage.setState((s) => ({
                  activity: s.activity.filter((a) => a.status === 'running')
                }))
              )
            }
          >
            Clear
          </button>
        )}
      </div>
      {activity.length === 0 ? (
        <p className="mt-1.5 text-[14px] text-muted">
          Nothing yet. Tasks Sage does on your PC will be listed here.
        </p>
      ) : (
        <ul className="scroll mt-1 min-h-0 flex-1">
          {activity.map((a) => (
            <li
              key={a.id}
              title={a.error ? `${a.label}: ${a.error}` : `${a.label} (${a.tool})`}
              className="flex items-baseline gap-2 py-1 text-[14px]"
            >
              <span className="flex-1 truncate">{a.label}</span>
              <time className="text-[13px] text-muted tabular-nums">
                {new Date(a.startedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </time>
              <span className={`capitalize ${STATUS_TONE[a.status]}`}>{a.status}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const VOICE: Record<VoiceStatus['state'], string> = {
  'not-installed': 'Not installed',
  installing: 'Installing',
  stopped: 'Off',
  starting: 'Starting',
  ready: 'Own voice, ready',
  error: 'Not working'
}

export function CommandCenter() {
  const online = useSage((s) => s.online)
  const tools = useSage((s) => s.tools.length)
  const activity = useSage((s) => s.activity)
  const { settings, hasKey, connection, voice, lastDelay } = useSage()
  const working = hasKey && connection !== 'bad-key'
  const count = (status: Activity['status']): number =>
    activity.filter((a) => a.status === status).length

  return (
    <aside
      aria-label="Command Center"
      className="panel ml-3 flex w-[clamp(256px,20vw,308px)] shrink-0 flex-col gap-3 p-3.5"
    >
      <h2 className="text-[16px] font-medium">Command Center</h2>

      <dl className="grid grid-cols-3">
        {(['done', 'running', 'failed'] as const).map((status) => (
          <div key={status} className="flex flex-col-reverse">
            <dt className="label">{status}</dt>
            <dd
              className={`text-[26px] leading-none font-medium tabular-nums ${STATUS_TONE[status]}`}
            >
              {count(status)}
            </dd>
          </div>
        ))}
      </dl>

      <dl className="border-t border-line pt-2">
        <Row name="AI model">{hasKey ? settings.model : 'Not set up'}</Row>
        <Row name="Voice engine">
          {!settings.speak
            ? 'Muted'
            : settings.voiceEngine === 'gemini'
              ? `Gemini, ${settings.fallbackVoice}`
              : VOICE[voice.state]}
        </Row>
        <Row name="AI connection">{online ? CONNECTION[connection][0] : 'No internet'}</Row>
        <Row name="Session">
          <SessionTimer />
        </Row>
        {lastDelay !== null && <Row name="Last reply after">{(lastDelay / 1000).toFixed(1)} s</Row>}
      </dl>

      <div className="grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-line bg-[#14282b]">
        <Tile name="Connection" value={online ? 'Online' : 'Offline'} note="Internet" />
        <Tile
          name="Automation"
          value={working ? (count('running') ? 'Working' : 'On') : 'Off'}
          note={working ? 'Asks if risky' : 'Needs a key'}
        />
        <Tile name="Tools" value={tools} note="Available" />
        <Tile
          name="Mode"
          value={settings.handsFree ? 'Hands-free' : 'One turn'}
          note={settings.handsFree ? 'Keeps listening' : 'Mic turns off after'}
        />
      </div>

      <MicLevel />
      <RecentActivity />

      <button
        type="button"
        onClick={emergencyStop}
        className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-[#b4232a] font-semibold tracking-wide text-white transition-colors hover:bg-[#cf2d35] active:bg-[#981b22]"
      >
        <OctagonX size={18} aria-hidden />
        EMERGENCY STOP
      </button>
    </aside>
  )
}
