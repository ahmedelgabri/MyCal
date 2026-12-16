import type { JSX, ReactNode } from 'react'

import { cn } from './cn'

/** Text that opens a page outside MyCal. It looks like a link wherever it is: colored and underlined. */
export function Link({
  href,
  className,
  children,
}: {
  href: string
  className?: string
  children: ReactNode
}): JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'rounded-[2px] text-(--mc-link) underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-(--mc-ring)',
        className,
      )}
    >
      {children}
    </a>
  )
}
