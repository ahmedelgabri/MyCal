import type { ComponentProps, JSX } from 'react'

import { cn } from './cn'

/*
 * Hover and press mix some of a button's own text color into its ground: a little more under a press.
 * Unlike a mix with the page's text, this shows in a theme whose accent is the text color.
 */
const LOOKS = {
  /** The one action a form or a question is there for. */
  primary: cn(
    'bg-(--mc-accent) text-(--mc-on-accent) shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.16)]',
    'hover:bg-[color-mix(in_oklab,var(--mc-accent)_88%,var(--mc-on-accent))] active:bg-[color-mix(in_oklab,var(--mc-accent)_78%,var(--mc-on-accent))] active:shadow-none',
  ),
  plain: cn(
    'bg-(--mc-button) shadow-[inset_0_0_0_1px_var(--mc-line-strong),0_1px_1px_rgb(0_0_0/0.06)]',
    'hover:bg-(--mc-hover) active:bg-(--mc-selected) active:shadow-[inset_0_0_0_1px_var(--mc-line-strong)]',
  ),
  /** No edge until the pointer is over it: for toolbars and for the lesser action in a row. */
  quiet: 'hover:bg-(--mc-hover) active:bg-(--mc-selected)',
  /** An action that removes something. */
  danger: cn(
    'bg-(--mc-danger) text-(--mc-on-danger)',
    'hover:bg-[color-mix(in_oklab,var(--mc-danger)_88%,var(--mc-on-danger))] active:bg-[color-mix(in_oklab,var(--mc-danger)_78%,var(--mc-on-danger))]',
  ),
} as const

const SIZES = {
  m: 'h-(--mc-control-h) px-2.5',
  s: 'h-(--mc-control-h-s) px-2',
  /** A square for one icon; give it an `aria-label`. */
  icon: 'size-(--mc-control-h)',
  'icon-s': 'size-(--mc-control-h-s)',
} as const

export interface Style {
  look?: keyof typeof LOOKS
  size?: keyof typeof SIZES
}

/** The classes of a button, for a link that must look like one. */
export function buttonClass({ look = 'plain', size = 'm' }: Style = {}): string {
  return cn(
    'mc-press inline-flex shrink-0 items-center justify-center gap-1.5 rounded-(--mc-r-m) text-(length:--mc-control-text) font-medium whitespace-nowrap outline-none select-none',
    'focus-visible:ring-2 focus-visible:ring-(--mc-ring) disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0',
    LOOKS[look],
    SIZES[size],
  )
}

export function Button({
  look,
  size,
  type = 'button',
  className,
  ...props
}: ComponentProps<'button'> & Style): JSX.Element {
  return <button type={type} className={cn(buttonClass({ look, size }), className)} {...props} />
}
