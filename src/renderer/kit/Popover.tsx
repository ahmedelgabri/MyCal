import { Popover as BasePopover } from '@base-ui/react/popover'
import { cn } from 'cn'
import type { JSX, ReactNode } from 'react'

import { useLeaving } from './Leaving'

/**
 * A popover beside a place on screen, such as an event or a sidebar row, instead of beside a button that
 * opens it. Escape and a press outside close it.
 */
export function Popover({
  anchor,
  side,
  align = 'start',
  label,
  onClose,
  className,
  children,
}: {
  anchor: DOMRect
  side: 'bottom' | 'right'
  align?: 'start' | 'center' | 'end'
  /** What the popover is, for screen readers and tests. */
  label: string
  onClose: () => void
  className?: string
  children: ReactNode
}): JSX.Element {
  const { leaving, gone } = useLeaving()
  return (
    <BasePopover.Root
      open={!leaving}
      onOpenChangeComplete={(open) => {
        if (!open) gone()
      }}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <BasePopover.Portal>
        <BasePopover.Positioner
          anchor={{ getBoundingClientRect: () => anchor }}
          side={side}
          align={align}
          sideOffset={6}
          className="z-50"
        >
          <BasePopover.Popup
            aria-label={label}
            aria-hidden={leaving || undefined}
            className={cn(
              'mc-appear flex max-h-[calc(100vh-1rem)] w-72 flex-col gap-4 overflow-y-auto wrap-anywhere',
              'rounded-(--mc-r-l) bg-(--mc-surface) p-2.5 text-(length:--mc-control-text) text-(--mc-text) shadow-(--mc-shadow) outline-none',
              className,
            )}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  )
}
