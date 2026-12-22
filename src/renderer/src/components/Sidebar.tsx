import { Brain, Camera, MessageSquare, Monitor, Settings, Wrench } from 'lucide-react'
import type { ConnectionState } from '../../../shared/types'
import { toggleCamera } from '../audio/camera'
import { toggleView, useSage, type View } from '../state/store'
import { IconButton } from './IconButton'
import { toggleSharing } from './SharePicker'

export const CONNECTION: Record<ConnectionState, [text: string, dot: string]> = {
  'no-key': ['Needs a key', 'bg-warning'],
  ready: ['Ready', 'bg-success'],
  offline: ["Can't reach Gemini", 'bg-danger'],
  'bad-key': ['Key not accepted', 'bg-danger'],
  limit: ['Limit reached', 'bg-warning'],
  error: ['Last try failed', 'bg-danger']
}

export function Sidebar() {
  const open = useSage((s) => (s.panelOpen ? s.view : null))
  const sharing = useSage((s) => s.sharing !== null)
  const camera = useSage((s) => s.camera !== null)
  const online = useSage((s) => s.online)
  const connection = useSage((s) => s.connection)
  const [text, dot] = online ? CONNECTION[connection] : ['No internet', 'bg-danger']
  const status = online ? `Gemini: ${text}` : text

  const section = (view: View): object => ({
    hint: 'right',
    active: open === view,
    'aria-expanded': open === view,
    onClick: () => toggleView(view)
  })

  return (
    <nav
      aria-label="Sections"
      className="relative z-20 flex w-[60px] shrink-0 flex-col items-center gap-1.5"
    >
      <IconButton icon={MessageSquare} name="Chat" {...section('chat')} />
      <IconButton icon={Brain} name="Memory" {...section('memory')} />
      <IconButton
        icon={Monitor}
        name={sharing ? 'Stop sharing screen' : 'Screen'}
        hint="right"
        active={sharing}
        onClick={toggleSharing}
      />
      <IconButton
        icon={Camera}
        name={camera ? 'Stop camera' : 'Camera'}
        hint="right"
        active={camera}
        onClick={() => void toggleCamera()}
      />
      <IconButton icon={Wrench} name="Tools" {...section('tools')} />
      <IconButton icon={Settings} name="Open settings" {...section('settings')} />
      <div
        role="status"
        aria-label={status}
        title={status}
        className="mt-auto grid size-9 place-items-center"
      >
        <span className={`size-2 rounded-full ${dot}`} />
      </div>
    </nav>
  )
}
