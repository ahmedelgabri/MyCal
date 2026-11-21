import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { cn } from 'cn'
import type { JSX } from 'react'

/** One thing that is in or out of a set. Name it with `aria-label`, or put it in a `<label>`. */
export function Checkbox({ className, ...props }: BaseCheckbox.Root.Props): JSX.Element {
  return (
    <BaseCheckbox.Root
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-(--mc-button) shadow-[inset_0_0_0_1px_var(--mc-line-strong)] outline-none',
        'focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:bg-(--mc-accent) data-checked:text-(--mc-on-accent) data-checked:shadow-none data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <BaseCheckbox.Indicator>
        <svg viewBox="0 0 16 16" className="size-3.5 stroke-2" aria-hidden>
          <path d="m3.5 8.5 3 3 6-7" />
        </svg>
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  )
}
