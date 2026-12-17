import type { JSX, ReactNode } from 'react'

import { cn } from './cn'
import { Cross } from './icons'

/**
 * One of several things added to a field, such as a guest, with `lead` before it, such as the person's
 * initials. `onRemove` gives it a button that takes it out, named `Remove <name>`.
 */
export function Chip({
  children,
  name,
  lead,
  onRemove,
}: {
  children: ReactNode
  name?: string
  lead?: ReactNode
  onRemove?: () => void
}): JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex h-(--mc-control-h-s) max-w-full items-center gap-1 pr-1 text-(length:--mc-control-text)',
        lead === undefined
          ? 'rounded-full bg-(--mc-field) pl-2.5'
          : 'rounded-[max(2px,calc(var(--mc-r-m)-4px))] bg-[color-mix(in_oklab,var(--mc-text)_16%,var(--mc-input))] pl-1 inset-ring-1 inset-ring-[color-mix(in_oklab,var(--mc-ring)_75%,transparent)]',
      )}
    >
      {lead}
      <span className="min-w-0 truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={name === undefined ? 'Remove' : `Remove ${name}`}
          onClick={onRemove}
          className="grid size-4 place-items-center rounded-full text-(--mc-text-2) outline-none hover:bg-(--mc-selected) hover:text-(--mc-text) focus-visible:ring-2 focus-visible:ring-(--mc-ring)"
        >
          <Cross className="size-2.5 stroke-2" />
        </button>
      ) : (
        <span className="w-1.5" />
      )}
    </span>
  )
}

/** A key of the keyboard, as shown next to a command. */
export function Key({ children }: { children: ReactNode }): JSX.Element {
  return (
    <kbd className="inline-grid h-5 min-w-5 place-items-center rounded-(--mc-r-s) bg-(--mc-field) px-1 font-(family-name:--mc-font) text-[11px] font-medium text-(--mc-text-2)">
      {children}
    </kbd>
  )
}
