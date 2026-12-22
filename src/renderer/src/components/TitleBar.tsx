import { Camera, Copy, Mic, MicOff, Minus, MonitorUp, Settings, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toggleCamera } from '../audio/camera'
import { toggleMicrophone } from '../audio/microphone'
import { call } from '../lib/api'
import { toggleView, useSage } from '../state/store'
import { IconButton } from './IconButton'
import { toggleSharing } from './SharePicker'

function WindowControls() {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    void call('window:is-maximized').then((on) => setMaximized(on ?? false))
    return window.sage.onMaximizedChanged(setMaximized)
  }, [])

  const base =
    'grid h-full w-[46px] place-items-center text-muted transition-colors hover:text-text'
  return (
    <div className="flex h-9 self-start">
      <button
        type="button"
        aria-label="Minimize"
        className={`${base} hover:bg-white/8`}
        onClick={() => void call('window:minimize')}
      >
        <Minus size={16} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restore' : 'Maximize'}
        className={`${base} hover:bg-white/8`}
        onClick={() => void call('window:toggle-maximize')}
      >
        {maximized ? (
          <Copy size={13} strokeWidth={1.5} className="-scale-x-100" />
        ) : (
          <Square size={13} strokeWidth={1.5} />
        )}
      </button>
      <button
        type="button"
        aria-label="Close"
        className={`${base} hover:bg-[#c42b1c] hover:text-white`}
        onClick={() => void call('window:close')}
      >
        <X size={17} strokeWidth={1.5} />
      </button>
    </div>
  )
}

export function TitleBar() {
  const mic = useSage((s) => s.mic)
  const camera = useSage((s) => s.camera !== null)
  const sharing = useSage((s) => s.sharing !== null)
  const settingsOpen = useSage((s) => s.panelOpen && s.view === 'settings')
  return (
    <header className="drag relative z-30 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center">
      <div />
      <div className="flex items-center gap-6">
        <h1 className="wordmark">SAGE</h1>
        <div className="flex items-center gap-1">
          <IconButton
            icon={mic === 'off' ? MicOff : Mic}
            name={mic === 'off' ? 'Turn on mic' : 'Turn off mic'}
            active={mic !== 'off'}
            onClick={toggleMicrophone}
          />
          <IconButton
            icon={Camera}
            name={camera ? 'Turn off camera' : 'Turn on camera'}
            active={camera}
            onClick={() => void toggleCamera()}
          />
          <IconButton
            icon={MonitorUp}
            name={sharing ? 'Stop sharing' : 'Share screen'}
            active={sharing}
            onClick={toggleSharing}
          />
          <IconButton
            icon={Settings}
            name="Settings"
            active={settingsOpen}
            onClick={() => toggleView('settings')}
          />
        </div>
      </div>
      <div className="flex h-full justify-end">
        <WindowControls />
      </div>
    </header>
  )
}
