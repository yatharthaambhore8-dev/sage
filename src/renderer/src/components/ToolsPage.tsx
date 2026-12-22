import { useSage } from '../state/store'
import { PanelHeader } from './PanelHeader'

const ASKS = {
  always: ['Always asks first', 'text-warning'],
  sometimes: ['Asks when it matters', 'text-muted'],
  never: ['', '']
} as const

export function ToolsPage() {
  const tools = useSage((s) => s.tools)
  const groups = [...new Set(tools.map((t) => t.group))]
  return (
    <>
      <PanelHeader title="Tools" />
      <p className="mt-1 px-1 text-[14px] text-muted">
        Sage can do these {tools.length} things on your PC. Just ask for them.
      </p>
      <div className="scroll -mr-2 mt-2 min-h-0 flex-1 pr-2">
        {groups.map((group) => (
          <section key={group} className="mt-3 px-1">
            <h3 className="font-medium">{group}</h3>
            <ul className="mt-1">
              {tools
                .filter((t) => t.group === group)
                .map((t) => (
                  <li
                    key={t.name}
                    className="flex items-baseline justify-between gap-3 border-b border-line py-1.5"
                  >
                    <span>{t.title}</span>
                    <span className={`text-[13px] whitespace-nowrap ${ASKS[t.asksFirst][1]}`}>
                      {ASKS[t.asksFirst][0]}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}
