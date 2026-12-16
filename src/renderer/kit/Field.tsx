import type { ComponentProps, JSX, ReactNode } from 'react'

import { cn } from './cn'
import { useStage } from './Stage'

/** A wrong value is marked with `aria-invalid`, which also tells a screen reader. */
const FIELD = cn(
  'w-full min-w-0 rounded-(--mc-r-m) bg-(--mc-input) px-2 text-(length:--mc-control-text) shadow-[inset_0_0_0_1px_var(--mc-line-strong)] outline-none',
  'placeholder:text-(--mc-text-2) disabled:pointer-events-none disabled:opacity-50',
  'focus-visible:shadow-[inset_0_0_0_1px_var(--mc-ring),0_0_0_2px_color-mix(in_oklab,var(--mc-ring)_30%,transparent)]',
  'aria-invalid:shadow-[inset_0_0_0_1.5px_var(--mc-bad)]',
)
const BARE_FIELD =
  'w-full min-w-0 bg-transparent text-(length:--mc-control-text) outline-none placeholder:text-(--mc-text-2) disabled:pointer-events-none disabled:opacity-50'

export function TextField({
  className,
  autoFocus,
  bare = false,
  ...props
}: ComponentProps<'input'> & {
  /** Drops the outer box, padding, and ring when rendered inside another frame like `ChipField` or a command bar. */
  bare?: boolean
}): JSX.Element {
  // A still must not take the focus, which would scroll the page to it.
  const still = useStage() !== null
  return (
    <input
      className={cn(bare ? BARE_FIELD : FIELD, !bare && 'h-(--mc-control-h)', className)}
      autoFocus={autoFocus === true && !still}
      {...props}
    />
  )
}

/**
 * A field that holds chips, such as guests, before the text typed in it. It draws the frame; the text
 * field in it has none of its own.
 */
export function ChipField({
  chips,
  invalid = false,
  children,
}: {
  chips: ReactNode
  invalid?: boolean
  children: ReactNode
}): JSX.Element {
  return (
    <div
      className={cn(
        'flex min-h-(--mc-control-h) w-full min-w-0 flex-wrap items-center gap-1 rounded-(--mc-r-m) bg-(--mc-input) p-0.5 shadow-[inset_0_0_0_1px_var(--mc-line-strong)]',
        'has-[input:focus-visible]:shadow-[inset_0_0_0_1px_var(--mc-ring),0_0_0_2px_color-mix(in_oklab,var(--mc-ring)_30%,transparent)]',
        invalid && 'shadow-[inset_0_0_0_1.5px_var(--mc-bad)]',
      )}
    >
      {chips}
      {children}
    </div>
  )
}

/** Grows with its text, from three lines. */
export function TextArea({ className, ...props }: ComponentProps<'textarea'>): JSX.Element {
  return <textarea className={cn(FIELD, 'field-sizing-content min-h-16 resize-none py-1.5', className)} {...props} />
}
