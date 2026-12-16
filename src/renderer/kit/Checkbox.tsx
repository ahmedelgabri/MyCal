import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import type { JSX } from 'react'

import { cn } from './cn'
import { Tick } from './icons'

/** One thing that is in or out of a set. Name it with `aria-label`, or put it in a `<label>`. */
export function Checkbox({
  className,
  ...props
}: Omit<BaseCheckbox.Root.Props, 'className'> & { className?: string }): JSX.Element {
  return (
    <BaseCheckbox.Root
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-(--mc-check-r) bg-(--mc-button) shadow-[inset_0_0_0_1px_var(--mc-line-strong)] outline-none',
        'focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:bg-(--mc-accent) data-checked:text-(--mc-on-accent) data-checked:shadow-none data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <BaseCheckbox.Indicator>
        <Tick className="size-3.5 stroke-2" />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  )
}
