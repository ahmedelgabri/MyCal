import { Button as BaseButton } from '@base-ui/react/button'
import { cn } from 'cn'
import type { JSX } from 'react'

const LOOKS = {
  /** The one action a form or a question is there for. */
  primary: 'bg-(--mc-accent) text-(--mc-on-accent) hover:opacity-85',
  plain: 'bg-(--mc-button) shadow-[inset_0_0_0_1px_var(--mc-line-strong)] hover:bg-(--mc-hover)',
  /** No edge until the pointer is over it: for toolbars and for the lesser action in a row. */
  quiet: 'text-(--mc-text-2) hover:bg-(--mc-hover) hover:text-(--mc-text)',
  /** An action that removes something. */
  danger: 'bg-(--mc-danger) text-(--mc-on-danger) hover:opacity-85',
} as const

const SIZES = {
  m: 'h-(--mc-control-h) px-2.5',
  s: 'h-(--mc-control-h-s) px-2',
  /** A square for one icon; give it an `aria-label`. */
  icon: 'size-(--mc-control-h)',
} as const

export function Button({
  look = 'plain',
  size = 'm',
  className,
  ...props
}: BaseButton.Props & { look?: keyof typeof LOOKS; size?: keyof typeof SIZES }): JSX.Element {
  return (
    <BaseButton
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-(--mc-r-m) text-(length:--mc-control-text) font-medium whitespace-nowrap outline-none select-none',
        'focus-visible:ring-2 focus-visible:ring-(--mc-ring) disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0',
        LOOKS[look],
        SIZES[size],
        className,
      )}
      {...props}
    />
  )
}
