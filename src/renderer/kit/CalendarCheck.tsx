import type { JSX, ReactNode } from 'react'

import { Tick } from './icons'

/** The calendars of one account under its name, with where they are from at the right. */
export function CalendarGroup({
  name,
  detail,
  children,
}: {
  /** The account, such as "iCloud" or a mail address. */
  name: string
  /** Where it is from or how much it holds, such as "Google" or "3 calendars". */
  detail: string
  children: ReactNode
}): JSX.Element {
  return (
    <div role="group" aria-label={name} className="mt-2 grid gap-px first:mt-0">
      <div className="mb-0.5 flex items-baseline justify-between px-1.5 text-xs font-semibold">
        {name}
        <small className="text-[11px] font-normal text-(--mc-text-2)">{detail}</small>
      </div>
      {children}
    </div>
  )
}

/**
 * A check in a calendar's color: filled when on, a ring when off. It goes in a `<label>` with the
 * calendar's name, which names it and makes the whole line a target.
 */
export function CalendarCheck({
  checked,
  color,
  onChange,
}: {
  checked: boolean
  color: string
  onChange: () => void
}): JSX.Element {
  return (
    <>
      <input type="checkbox" className="sr-only" checked={checked} onChange={onChange} />
      <span
        aria-hidden
        data-checked={checked || undefined}
        className="mc-check grid size-3.5 shrink-0 place-items-center rounded-(--mc-check-r) text-white"
        style={{ background: checked ? color : 'transparent', boxShadow: `inset 0 0 0 1.5px ${color}` }}
      >
        <Tick className="size-2.5 stroke-[2.2]" />
      </span>
    </>
  )
}
