import { Component, type ReactNode } from 'react'
import { call } from '../lib/api'

/** Shown instead of an empty window if the interface itself breaks. */
export class CrashScreen extends Component<{ children: ReactNode }, { crashed: boolean }> {
  override state = { crashed: false }

  static getDerivedStateFromError(): { crashed: boolean } {
    return { crashed: true }
  }

  override componentDidCatch(): void {
    void call('app:stop')
  }

  override render(): ReactNode {
    if (!this.state.crashed) return this.props.children
    return (
      <div role="alert" className="drag grid h-full place-content-center gap-3 text-center">
        <p className="text-[22px] font-medium">Sage's window had a problem</p>
        <p className="text-muted">Everything was stopped. Your chats are saved.</p>
        <div className="flex justify-center gap-2">
          <button type="button" className="button-main" onClick={() => location.reload()}>
            Reload
          </button>
          <button type="button" className="button-quiet" onClick={() => void call('window:close')}>
            Close
          </button>
        </div>
      </div>
    )
  }
}
