import type { JSX, ReactNode } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from './components/ui/popover'

/**
 * A popover beside a place on screen, such as an event or a sidebar row, instead of beside a button that
 * opens it. Escape and a press outside close it.
 */
export function AnchoredPopover({
  anchor,
  side,
  align = 'start',
  className,
  label,
  onClose,
  children,
}: {
  anchor: DOMRect
  side: 'bottom' | 'right'
  align?: 'start' | 'center' | 'end'
  className?: string
  label: string
  onClose: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      {/* The popover is placed against its "trigger": an empty box over the anchor. */}
      <PopoverTrigger
        nativeButton={false}
        render={
          <span
            aria-hidden="true"
            style={{
              position: 'fixed',
              left: anchor.left,
              top: anchor.top,
              width: anchor.width,
              height: anchor.height,
              pointerEvents: 'none',
            }}
          />
        }
      />
      <PopoverContent side={side} align={align} sideOffset={6} className={className} aria-label={label}>
        {children}
      </PopoverContent>
    </Popover>
  )
}
