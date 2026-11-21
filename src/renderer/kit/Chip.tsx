import type { JSX, ReactNode } from 'react'

import { Cross } from './icons'

/** One of several things added to a field, such as a guest. `onRemove` gives it a button that takes it out. */
export function Chip({ children, onRemove }: { children: ReactNode; onRemove?: () => void }): JSX.Element {
  return (
    <span className="inline-flex h-(--mc-control-h-s) max-w-full items-center gap-1 rounded-full bg-(--mc-field) pr-1 pl-2.5 text-(length:--mc-control-text)">
      <span className="min-w-0 truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label="Remove"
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
