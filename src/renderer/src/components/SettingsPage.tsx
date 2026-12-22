import { useEffect, useId, useState, type ReactNode } from 'react'
import { KNOWN_MODELS } from '../../../shared/defaults'
import type { ModelInfo, Settings } from '../../../shared/types'
import { player } from '../audio/player'
import { call } from '../lib/api'
import { showInfo, useSage } from '../state/store'
import { CONNECTION } from './Sidebar'
import { PanelHeader } from './PanelHeader'

const save = (patch: Partial<Settings>): void => void call('settings:update', patch)

/** Gemini's prebuilt female voices. */
const VOICES = {
  Achernar: 'soft',
  Aoede: 'breezy',
  Autonoe: 'bright',
  Callirrhoe: 'easy-going',
  Despina: 'smooth',
  Erinome: 'clear',
  Gacrux: 'mature',
  Kore: 'firm',
  Laomedeia: 'upbeat',
  Leda: 'youthful',
  Sulafat: 'warm',
  Vindemiatrix: 'gentle',
  Zephyr: 'bright'
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-b border-line px-1 py-4 last:border-0">
      <h3 className="text-[16px] font-medium">{title}</h3>
      <div className="mt-2 space-y-3">{children}</div>
    </section>
  )
}

function Field({
  name,
  note,
  children
}: {
  name: string
  note?: string
  children(id: string): ReactNode
}) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[14px]">
        {name}
      </label>
      {children(id)}
      {note && <p className="mt-1 text-[13px] text-muted">{note}</p>}
    </div>
  )
}

function Switch({
  name,
  note,
  on,
  onChange
}: {
  name: string
  note?: string
  on: boolean
  onChange(on: boolean): void
}) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p id={id} className="text-[14px]">
          {name}
        </p>
        {note && <p className="text-[13px] text-muted">{note}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={id}
        onClick={() => onChange(!on)}
        className={`mt-0.5 h-[22px] w-[40px] shrink-0 rounded-full p-[3px] transition-colors ${on ? 'bg-accent' : 'bg-white/14'}`}
      >
        <span
          className={`block size-4 rounded-full transition-transform ${on ? 'translate-x-[18px] bg-ink' : 'bg-text'}`}
        />
      </button>
    </div>
  )
}

function Slider({
  name,
  value,
  min,
  max,
  low,
  high,
  onChange
}: {
  name: string
  value: number
  min: number
  max: number
  low: string
  high: string
  onChange(value: number): void
}) {
  // Follows the thumb while dragging, and saves once it is let go.
  const [now, setNow] = useState(value)
  useEffect(() => setNow(value), [value])
  const commit = (): void => {
    if (now !== value) onChange(now)
  }
  return (
    <Field name={name}>
      {(id) => (
        <>
          <input
            id={id}
            type="range"
            min={min}
            max={max}
            step={0.05}
            value={now}
            onChange={(event) => setNow(Number(event.target.value))}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
            className="block w-full"
          />
          <div className="flex justify-between text-[13px] text-muted">
            <span>{low}</span>
            <span className="tabular-nums">{now.toFixed(2)}</span>
            <span>{high}</span>
          </div>
        </>
      )}
    </Field>
  )
}

/** Saves when the user leaves the field. */
function TextSetting({
  id,
  value,
  max,
  placeholder,
  long = false,
  onSave
}: {
  id: string
  value: string
  max: number
  placeholder: string
  long?: boolean
  onSave(text: string): void
}) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const common = {
    id,
    placeholder,
    maxLength: max,
    dir: 'auto',
    value: text,
    onBlur: () => {
      if (text.trim() !== value) onSave(text.trim())
    }
  }
  return long ? (
    <textarea
      {...common}
      rows={3}
      onChange={(event) => setText(event.target.value)}
      className="field resize-none"
    />
  ) : (
    <input {...common} onChange={(event) => setText(event.target.value)} className="field" />
  )
}

function GeminiSection() {
  const { hasKey, connection, settings } = useSage()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [models, setModels] = useState<ModelInfo[]>([])

  useEffect(() => {
    if (!hasKey) return setModels([])
    // A used-up limit or a busy model must not hide the list: that is when another one is needed.
    if (connection === 'bad-key') return
    let stale = false
    void call('settings:models').then((list) => {
      if (!stale && list) setModels(list)
    })
    return () => {
      stale = true
    }
  }, [hasKey, connection])

  const test = async (): Promise<void> => {
    setBusy(true)
    setResult(null)
    setResult((await call('settings:test-key')) ?? { ok: false, message: 'The test failed.' })
    setBusy(false)
  }
  const saveKey = async (): Promise<void> => {
    setBusy(true)
    await call('settings:set-key', { key: key.trim() })
    setKey('')
    if (useSage.getState().hasKey) await test()
    setBusy(false)
  }
  const choices = [
    ...KNOWN_MODELS,
    ...models.filter((m) => !KNOWN_MODELS.some((k) => k.id === m.id))
  ]
  if (!choices.some((m) => m.id === settings.model)) {
    choices.push({ id: settings.model, name: settings.model })
  }

  return (
    <Section title="Gemini">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (key.trim()) void saveKey()
        }}
      >
        <Field
          name="API key"
          note="Get a free key at aistudio.google.com/apikey. It is encrypted by Windows and stays on this PC."
        >
          {(id) => (
            <div className="flex gap-2">
              <input
                id={id}
                type="password"
                autoComplete="off"
                placeholder={hasKey ? 'A key is saved. Paste a new one to replace it' : 'Paste key'}
                value={key}
                maxLength={400}
                onChange={(event) => setKey(event.target.value)}
                className="field min-w-0 flex-1"
              />
              <button type="submit" disabled={busy || !key.trim()} className="button-main">
                Save
              </button>
            </div>
          )}
        </Field>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || !hasKey}
          onClick={() => void test()}
          className="button-quiet"
        >
          {busy ? 'Testing…' : 'Test connection'}
        </button>
        {hasKey && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setResult(null)
              void call('settings:set-key', { key: '' })
            }}
            className="button-quiet"
          >
            Remove key
          </button>
        )}
        <p
          role="status"
          className={`text-[14px] ${result ? (result.ok ? 'text-success' : 'text-danger') : 'text-muted'}`}
        >
          {result?.message ?? CONNECTION[connection][0]}
        </p>
      </div>
      <p className="rounded-[10px] border border-warning/30 px-3 py-2 text-[13px] text-muted">
        Your voice, messages, memories and any picture Sage looks at go to Google. With a free key
        Google may use them to improve its products, so keep private things out.
      </p>
      <Field name="Model" note={hasKey ? undefined : 'You can choose after you save a key.'}>
        {(id) => (
          <select
            id={id}
            value={settings.model}
            disabled={!hasKey}
            onChange={(event) => save({ model: event.target.value })}
            className="field"
          >
            {choices.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        name="Thinking"
        note="More thinking helps with hard questions, but answers start later."
      >
        {(id) => (
          <select
            id={id}
            value={settings.thinking}
            onChange={(event) => save({ thinking: event.target.value as Settings['thinking'] })}
            className="field"
          >
            <option value="minimal">Fastest</option>
            <option value="low">Fast</option>
            <option value="medium">Balanced</option>
            <option value="high">Deep</option>
          </select>
        )}
      </Field>
    </Section>
  )
}

const VOICE_TEXT = {
  'not-installed': 'Not installed. It downloads about 6 GB once and needs an NVIDIA graphics card.',
  installing: 'Installing',
  stopped: 'Off',
  starting: 'Starting. This takes about 15 seconds.',
  ready: 'Ready',
  error: 'Not working'
}

function VoiceSection() {
  const { voice, settings, hasKey } = useSage()
  const cloned = settings.voiceEngine === 'cloned'
  const canPreview = cloned ? voice.state === 'ready' : hasKey
  return (
    <Section title="Voice">
      <Switch name="Speak answers" on={settings.speak} onChange={(speak) => save({ speak })} />
      <Field name="Voice">
        {(id) => (
          <select
            id={id}
            value={settings.voiceEngine}
            onChange={(event) =>
              save({ voiceEngine: event.target.value as Settings['voiceEngine'] })
            }
            className="field"
          >
            <option value="cloned">Sage's own voice, made on this PC</option>
            <option value="gemini">Gemini voice, made by Google</option>
          </select>
        )}
      </Field>
      {cloned && (
        <div role="status" className="rounded-[10px] border border-line px-3 py-2">
          <p className="text-[14px]">{VOICE_TEXT[voice.state]}</p>
          {voice.detail && <p className="text-[13px] text-muted">{voice.detail}</p>}
          {voice.progress !== null && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-accent/12">
              <div
                className="h-full origin-left rounded-full bg-accent"
                style={{ transform: `scaleX(${voice.progress})` }}
              />
            </div>
          )}
          {voice.state === 'not-installed' && (
            <button
              type="button"
              className="button-main mt-2"
              onClick={() => void call('voice:install')}
            >
              Install voice
            </button>
          )}
          {voice.state === 'installing' && (
            <button
              type="button"
              className="button-quiet mt-2"
              onClick={() => void call('voice:cancel-install')}
            >
              Pause
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!canPreview || !settings.speak}
          className="button-quiet"
          onClick={() => void call('voice:preview')}
        >
          Play a sample
        </button>
        {cloned && (
          <button
            type="button"
            disabled={voice.state !== 'ready' && voice.state !== 'error'}
            className="button-quiet"
            onClick={() =>
              void call('voice:replace-reference').then((changed) => {
                if (changed) showInfo('Voice changed', 'Play a sample to hear it.')
              })
            }
          >
            Change voice clip
          </button>
        )}
      </div>
      <Slider
        name="Speed"
        value={settings.speed}
        min={0.8}
        max={1.3}
        low="Slower"
        high="Faster"
        onChange={(speed) => save({ speed })}
      />
      {cloned && (
        <Slider
          name="Expressiveness"
          value={settings.expressiveness}
          min={0.25}
          max={1}
          low="Calm"
          high="Lively"
          onChange={(expressiveness) => save({ expressiveness })}
        />
      )}
      {cloned && (
        <Switch
          name="Use the Gemini voice as a backup"
          note="When the own voice fails, the answer text is sent to Google to be spoken."
          on={settings.voiceFallback}
          onChange={(voiceFallback) => save({ voiceFallback })}
        />
      )}
      {(!cloned || settings.voiceFallback) && (
        <Field name={cloned ? 'Backup voice' : 'Gemini voice'}>
          {(id) => (
            <select
              id={id}
              value={settings.fallbackVoice}
              onChange={(event) => save({ fallbackVoice: event.target.value })}
              className="field"
            >
              {Object.entries(VOICES).map(([voiceName, style]) => (
                <option key={voiceName} value={voiceName}>
                  {voiceName} ({style})
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </Section>
  )
}

function DevicesSection() {
  const settings = useSage((s) => s.settings)
  const mic = useSage((s) => s.mic)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])

  useEffect(() => {
    const read = (): void => void navigator.mediaDevices.enumerateDevices().then(setDevices)
    read()
    navigator.mediaDevices.addEventListener('devicechange', read)
    return () => navigator.mediaDevices.removeEventListener('devicechange', read)
    // Windows only tells the names once the microphone has been used.
  }, [mic])

  const select = (kind: MediaDeviceKind, value: string, onChange: (id: string) => void) =>
    function DeviceSelect(id: string) {
      const list = devices.filter(
        (d) => d.kind === kind && d.deviceId && !['default', 'communications'].includes(d.deviceId)
      )
      return (
        <select
          id={id}
          value={list.some((d) => d.deviceId === value) ? value : ''}
          onChange={(event) => onChange(event.target.value)}
          className="field"
        >
          <option value="">Windows default</option>
          {list.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Device ${i + 1}`}
            </option>
          ))}
        </select>
      )
    }

  return (
    <Section title="Microphone and speaker">
      <Field name="Microphone">
        {select('audioinput', settings.micId, (micId) => save({ micId }))}
      </Field>
      <Field name="Speaker">
        {select('audiooutput', settings.speakerId, (speakerId) => {
          save({ speakerId })
          void player.useSpeaker(speakerId)
        })}
      </Field>
      <Switch
        name="Hands-free"
        note="Keep listening after each answer. When off, the mic turns off after you speak once."
        on={settings.handsFree}
        onChange={(handsFree) => save({ handsFree })}
      />
      <Field
        name="Wait before answering"
        note="How long you can pause in the middle of a sentence before Sage starts to answer."
      >
        {(id) => (
          <select
            id={id}
            value={settings.patience}
            onChange={(event) => save({ patience: event.target.value as Settings['patience'] })}
            className="field"
          >
            <option value="quick">Short (half a second)</option>
            <option value="normal">Normal (about 1 second)</option>
            <option value="patient">Long (1.5 seconds)</option>
          </select>
        )}
      </Field>
    </Section>
  )
}

/** Turns a key press into the name Electron uses, such as Control+Alt+S. */
function toHotkey(event: React.KeyboardEvent): string | null {
  const { code } = event
  const key = /^Key[A-Z]$/.test(code)
    ? code.slice(3)
    : /^Digit\d$/.test(code)
      ? code.slice(5)
      : /^F\d{1,2}$/.test(code)
        ? code
        : code === 'Space'
          ? 'Space'
          : null
  const held = [
    event.ctrlKey && 'Control',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift'
  ].filter(Boolean)
  if (!key || (!key.startsWith('F') && !event.ctrlKey && !event.altKey)) return null
  return [...held, key].join('+')
}

function Hotkey({ name, value, onSave }: { name: string; value: string; onSave(k: string): void }) {
  const [recording, setRecording] = useState(false)
  const taken = useSage((s) => s.hotkeyProblems.includes(value))
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[14px]">{name}</span>
        <button
          type="button"
          aria-label={`${name}: ${value}. Press to change`}
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(event) => {
            if (!recording) return
            event.preventDefault()
            if (event.key === 'Escape') return setRecording(false)
            const next = toHotkey(event)
            if (!next) return
            setRecording(false)
            onSave(next)
          }}
          className={`button-quiet min-w-[150px] ${recording ? 'border-accent! text-glow' : ''}`}
        >
          {recording
            ? 'Press the new keys'
            : value.replace('Control', 'Ctrl').replaceAll('+', ' + ')}
        </button>
      </div>
      {taken && (
        <p className="mt-1 text-[13px] text-danger">
          These keys don't work. Another app may be using them, so choose different ones.
        </p>
      )}
    </div>
  )
}

export function SettingsPage() {
  const settings = useSage((s) => s.settings)
  const version = useSage((s) => s.version)
  return (
    <>
      <PanelHeader title="Settings" />
      <div className="scroll -mr-2 min-h-0 flex-1 pr-2">
        <GeminiSection />
        <VoiceSection />
        <DevicesSection />
        <Section title="Shortcuts">
          <Hotkey
            name="Talk to Sage"
            value={settings.talkHotkey}
            onSave={(talkHotkey) => save({ talkHotkey })}
          />
          <Hotkey
            name="Emergency Stop"
            value={settings.stopHotkey}
            onSave={(stopHotkey) => save({ stopHotkey })}
          />
        </Section>
        <Section title="You and Sage">
          <Field name="What Sage calls you">
            {(id) => (
              <TextSetting
                id={id}
                value={settings.userName}
                max={60}
                placeholder="Your name"
                onSave={(userName) => save({ userName })}
              />
            )}
          </Field>
          <Field
            name="Personality"
            note="Sage has her own moods and feelings. Add your wishes here."
          >
            {(id) => (
              <TextSetting
                id={id}
                long
                value={settings.personality}
                max={1500}
                placeholder="For example: joke a little, and keep answers very short"
                onSave={(personality) => save({ personality })}
              />
            )}
          </Field>
        </Section>
        <Section title="Windows">
          <Switch
            name="Start with Windows"
            note={import.meta.env.DEV ? 'Works in the installed app only.' : undefined}
            on={settings.startWithWindows}
            onChange={(startWithWindows) => save({ startWithWindows })}
          />
          <Switch
            name="Keep running in the tray"
            note="Closing the window hides Sage next to the clock. Quit from the tray icon."
            on={settings.minimizeToTray}
            onChange={(minimizeToTray) => save({ minimizeToTray })}
          />
          <p className="text-[13px] text-muted">Sage {version}</p>
        </Section>
      </div>
    </>
  )
}
