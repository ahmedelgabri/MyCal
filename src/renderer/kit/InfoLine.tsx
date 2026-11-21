import type { JSX, ReactNode } from 'react'

/** One fact about a thing, with an icon that says what kind of fact: a place, the guests, a note. */
export function InfoLine({ icon, children }: { icon: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <div className="grid grid-cols-[20px_1fr] items-start text-(--mc-text-2)">
      <span className="mt-px text-(--mc-text-3) [&_svg]:size-3.5">{icon}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
