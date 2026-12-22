import { MotionConfig } from 'framer-motion'
import { useEffect } from 'react'
import { ApprovalDialog } from './components/ApprovalDialog'
import { CommandCenter } from './components/CommandCenter'
import { SharePicker } from './components/SharePicker'
import { Sidebar } from './components/Sidebar'
import { SidePanel } from './components/SidePanel'
import { Stage } from './components/Stage'
import { TitleBar } from './components/TitleBar'
import { VoiceDock } from './components/VoiceDock'
import { useStillness } from './lib/useStillness'
import { connect } from './state/events'

export function App() {
  const still = useStillness()
  useEffect(connect, [])
  return (
    <MotionConfig reducedMotion={still ? 'always' : 'never'}>
      <div className="flex h-full flex-col">
        <TitleBar />
        <div className="flex min-h-0 flex-1 pr-3 pb-3">
          <Sidebar />
          <SidePanel />
          <main className="flex min-w-0 flex-1 flex-col">
            <Stage />
            <VoiceDock />
          </main>
          <CommandCenter />
        </div>
      </div>
      <SharePicker />
      <ApprovalDialog />
    </MotionConfig>
  )
}
