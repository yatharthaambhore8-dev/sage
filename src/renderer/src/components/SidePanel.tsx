import { AnimatePresence, motion } from 'framer-motion'
import type { ComponentType } from 'react'
import { useSage, type View } from '../state/store'
import { ChatPanel } from './ChatPanel'
import { MemoryPage } from './MemoryPage'
import { SettingsPage } from './SettingsPage'
import { ToolsPage } from './ToolsPage'

const PAGES: Record<View, { name: string; width: string; page: ComponentType }> = {
  chat: { name: 'Conversation history', width: 'w-[clamp(248px,21vw,330px)]', page: ChatPanel },
  memory: { name: 'Memory', width: 'w-[clamp(380px,34vw,520px)]', page: MemoryPage },
  tools: { name: 'Tools', width: 'w-[clamp(380px,34vw,520px)]', page: ToolsPage },
  settings: { name: 'Settings', width: 'w-[clamp(400px,36vw,560px)]', page: SettingsPage }
}

/** One panel beside Sage for every section, so she stays in view. */
export function SidePanel() {
  const open = useSage((s) => s.panelOpen)
  const { name, width, page: Page } = PAGES[useSage((s) => s.view)]
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.aside
          aria-label={name}
          className="shrink-0 overflow-hidden"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 'auto', opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.3, 0, 0.1, 1] }}
        >
          <div className={`h-full pr-3 ${width}`}>
            <div className="panel flex h-full flex-col p-3">
              <Page />
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
