import type { LucideIcon } from 'lucide-react'
import type { ComponentProps } from 'react'

interface Props extends ComponentProps<'button'> {
  icon: LucideIcon
  name: string
  active?: boolean
  hint?: 'right' | 'below' | 'below-end'
}

const HINT = {
  right: 'left-full top-1/2 ml-2 -translate-y-1/2',
  below: 'top-full left-1/2 mt-2 -translate-x-1/2',
  'below-end': 'top-full right-0 mt-2'
}

export function IconButton({ icon: Icon, name, active = false, hint = 'below', ...rest }: Props) {
  const tone = active
    ? 'bg-accent/14 text-glow'
    : 'text-muted enabled:hover:bg-accent/8 enabled:hover:text-text disabled:opacity-45'
  return (
    <button
      type="button"
      aria-label={name}
      className={`group relative grid size-9 shrink-0 place-items-center rounded-[10px] transition-colors ${tone}`}
      {...rest}
    >
      <Icon size={18} strokeWidth={1.7} aria-hidden />
      <span
        aria-hidden
        className={`pointer-events-none absolute z-50 rounded-md border border-line bg-[#10202a] px-2 py-1 text-[13px] leading-tight whitespace-nowrap text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 ${HINT[hint]}`}
      >
        {name}
      </span>
    </button>
  )
}
