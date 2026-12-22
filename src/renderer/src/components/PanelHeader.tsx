import { PanelLeftClose } from 'lucide-react'
import type { ReactNode } from 'react'
import { useSage } from '../state/store'
import { IconButton } from './IconButton'

export function PanelHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center pl-1">
      <h2 className="flex-1 whitespace-nowrap text-[16px] font-medium">{title}</h2>
      {children}
      <IconButton
        icon={PanelLeftClose}
        name="Hide"
        hint="below-end"
        onClick={() => useSage.setState({ panelOpen: false })}
      />
    </div>
  )
}
