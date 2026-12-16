import { Switch as BaseSwitch } from '@base-ui/react/switch'
import type { JSX } from 'react'

import { cn } from './cn'

/** On or off, with effect at once. Name it with `aria-label`, or put it in a `<label>`. */
export function Switch({
  className,
  ...props
}: Omit<BaseSwitch.Root.Props, 'className'> & { className?: string }): JSX.Element {
  return (
    <BaseSwitch.Root
      className={cn(
        'mc-move group relative inline-flex h-[17px] w-7 shrink-0 items-center rounded-full bg-(--mc-line-strong) p-px outline-none',
        'focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:bg-(--mc-accent) data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <BaseSwitch.Thumb className="mc-move block size-[15px] rounded-full bg-(--mc-knob) group-data-checked:translate-x-[11px] group-data-checked:bg-(--mc-on-accent)" />
    </BaseSwitch.Root>
  )
}
