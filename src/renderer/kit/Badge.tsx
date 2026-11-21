import type { JSX, ReactNode } from 'react'

/** A word or two that says what state a thing is in, such as "Free" on an event or "Advanced" on a choice. */
export function Badge({ children }: { children: ReactNode }): JSX.Element {
  return (
    <span className="inline-flex h-[18px] items-center rounded-full bg-(--mc-field) px-1.5 text-[11px] whitespace-nowrap text-(--mc-text-2)">
      {children}
    </span>
  )
}
