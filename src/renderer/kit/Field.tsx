import { Input } from '@base-ui/react/input'
import { cn } from 'cn'
import type { ComponentProps, JSX } from 'react'

import { useStage } from './Stage'

/** A wrong value is marked with `aria-invalid`, which also tells a screen reader. */
const FIELD = cn(
  'w-full min-w-0 rounded-(--mc-r-m) bg-(--mc-input) px-2 text-(length:--mc-control-text) shadow-[inset_0_0_0_1px_var(--mc-line-strong)] outline-none',
  'placeholder:text-(--mc-text-2) disabled:pointer-events-none disabled:opacity-50',
  'focus-visible:shadow-[inset_0_0_0_1px_var(--mc-ring),0_0_0_2px_color-mix(in_oklab,var(--mc-ring)_30%,transparent)]',
  'aria-invalid:shadow-[inset_0_0_0_1.5px_var(--mc-bad)]',
)

export function TextField({ className, autoFocus, ...props }: ComponentProps<'input'>): JSX.Element {
  // A still must not take the focus, which would scroll the page to it.
  const still = useStage() !== null
  return (
    <Input className={cn(FIELD, 'h-(--mc-control-h)', className)} autoFocus={autoFocus === true && !still} {...props} />
  )
}

/** Grows with its text, from three lines. */
export function TextArea({ className, ...props }: ComponentProps<'textarea'>): JSX.Element {
  return <textarea className={cn(FIELD, 'field-sizing-content min-h-16 resize-none py-1.5', className)} {...props} />
}
