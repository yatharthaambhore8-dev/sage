import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  title: string
  /** Runs for Esc and for the cancel button of the content. */
  onCancel(): void
  wide?: boolean
  children: ReactNode
}

/** A native modal dialog: the browser keeps the focus inside and blocks the rest of the window. */
export function Dialog({ title, onCancel, wide = false, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
      className={`m-auto max-h-[82vh] w-full flex-col rounded-[16px] border border-[rgba(94,234,212,0.24)] bg-panel p-5 text-text open:flex ${wide ? 'max-w-[760px]' : 'max-w-[460px]'}`}
    >
      <h2 className="text-[19px] leading-tight font-medium">{title}</h2>
      {children}
    </dialog>
  )
}

interface ConfirmProps {
  title: string
  body: string
  confirm: string
  onConfirm(): void
  onCancel(): void
}

export function ConfirmDialog({ title, body, confirm, onConfirm, onCancel }: ConfirmProps) {
  return (
    <Dialog title={title} onCancel={onCancel}>
      <p className="mt-2 text-muted">{body}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" autoFocus className="button-quiet" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="button-main bg-[#b4232a] text-white hover:bg-[#cf2d35]!"
          onClick={onConfirm}
        >
          {confirm}
        </button>
      </div>
    </Dialog>
  )
}
