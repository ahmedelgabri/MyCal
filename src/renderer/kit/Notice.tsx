import type { JSX, ReactNode } from 'react'

/** A short message at the bottom of the window that goes by itself. The caller decides when. */
export function Toast({ children, action }: { children: ReactNode; action?: ReactNode }): JSX.Element {
  return (
    <div
      role="status"
      className="fixed bottom-5 left-1/2 z-50 flex max-w-[min(480px,calc(100vw-40px))] -translate-x-1/2 items-center gap-3 rounded-(--mc-r-m) bg-(--mc-text) px-3 py-2 text-(length:--mc-control-text) wrap-anywhere text-(--mc-canvas) shadow-(--mc-shadow)"
    >
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  )
}

/** One line above the calendar that stays until its cause is gone, with what the user can do about it. */
export function Banner({
  children,
  actions,
  urgent = false,
}: {
  children: ReactNode
  actions?: ReactNode
  /** Read out at once: something stopped working. */
  urgent?: boolean
}): JSX.Element {
  return (
    <div
      role={urgent ? 'alert' : 'status'}
      className="flex items-center gap-4 border-b border-(--mc-line) bg-(--mc-field) px-4 py-2 text-[13px] wrap-anywhere text-(--mc-text)"
    >
      <span className="min-w-0 flex-1">{children}</span>
      {actions !== undefined && <span className="flex shrink-0 gap-2">{actions}</span>}
    </div>
  )
}
