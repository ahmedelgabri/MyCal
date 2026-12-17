import type { JSX, ReactNode } from 'react'

import { cn } from './cn'

/** Settings that belong together: a heading, a line that says what they are for, and the rows in one frame. */
export function SettingGroup({
  title,
  lead,
  children,
  className,
}: {
  title: string
  lead: string
  children: ReactNode
  className?: string
}): JSX.Element {
  return (
    <section className={cn('mb-4.5 last:mb-0', className)}>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <p className="mb-3.5 text-(--mc-text-2)">{lead}</p>
      <div className="rounded-(--mc-r-m) bg-(--mc-group) shadow-[inset_0_0_0_1px_var(--mc-group-line)] [&>*+*]:border-t [&>*+*]:border-(--mc-line)">
        {children}
      </div>
    </section>
  )
}

/**
 * One setting: its name, what it does under the name, and its control at the right. With `asLabel` the whole
 * row names the control and a click anywhere on it works; use that for a single switch or checkbox only.
 */
export function SettingRow({
  name,
  hint,
  asLabel = false,
  children,
}: {
  name: ReactNode
  hint?: ReactNode
  asLabel?: boolean
  children?: ReactNode
}): JSX.Element {
  const Row = asLabel ? 'label' : 'div'
  return (
    <Row className="flex min-h-[50px] items-center gap-4 px-3.5 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block">{name}</span>
        {hint !== undefined && hint !== '' && (
          <small className="block text-xs whitespace-pre-line text-(--mc-text-2)">{hint}</small>
        )}
      </span>
      {children}
    </Row>
  )
}
