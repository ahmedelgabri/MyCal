import { Effect } from 'effect'
import { useState, type ComponentProps, type JSX, type ReactNode } from 'react'

import { run, useLatestRun } from '../dom-effects'
import { Button } from './Button'
import { cn } from './cn'
import { Copy, Tick } from './icons'

/** How long a copy button says it copied, before it reads as before. */
const COPIED_MS = 1500

/** Copies with `copy`, then says so for `COPIED_MS`: whether it says so now, and the click that copies. */
function useCopied(copy: Effect.Effect<void, unknown>): [boolean, () => void] {
  const [shown, setShown] = useState(false)
  // A second click starts the moment again.
  const flash = useLatestRun()
  const show = (value: boolean): Effect.Effect<void> =>
    Effect.sync(() => {
      setShown(value)
    })
  const saysCopied = show(true).pipe(Effect.andThen(Effect.sleep(COPIED_MS)), Effect.andThen(show(false)))
  const click = (): void => {
    run(
      copy.pipe(
        Effect.andThen(
          Effect.sync(() => {
            flash(saysCopied)
          }),
        ),
      ),
    )
  }
  return [shown, click]
}

/**
 * A button that puts something on the clipboard and says so for a moment. Both labels take their room
 * all the time, so the button keeps its width and nothing beside it moves.
 */
export function CopyButton({
  copy,
  copied = 'Copied',
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick' | 'children'> & {
  copy: Effect.Effect<void, unknown>
  /** What the button says once it has copied. */
  copied?: ReactNode
  children: ReactNode
}): JSX.Element {
  const [shown, click] = useCopied(copy)
  return (
    <Button {...props} onClick={click}>
      <span className="inline-grid *:[grid-area:1/1]" aria-live="polite">
        <span className={cn('inline-flex items-center gap-1.5', shown && 'invisible')}>{children}</span>
        <span className={cn('inline-flex items-center justify-center gap-1.5', !shown && 'invisible')}>
          <Tick />
          {copied}
        </span>
      </span>
    </Button>
  )
}

/**
 * A short value to type somewhere else, such as a meeting ID, in a code font. The copy icon says a click
 * copies it; for a moment after, the icon is a tick. The value stays, so nothing moves.
 */
export function CopyCode({
  value,
  label,
  copy,
}: {
  value: string
  /** What the value is, for the button's name: "Copy ID". */
  label: string
  copy: Effect.Effect<void, unknown>
}): JSX.Element {
  const [shown, click] = useCopied(copy)
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-[22px] items-center justify-center gap-1.5 rounded-(--mc-r-s) bg-(--mc-field) pr-1 pl-1.5 font-mono text-xs font-medium whitespace-nowrap text-(--mc-text) shadow-[inset_0_0_0_1px_var(--mc-line)] outline-none select-none',
        'hover:shadow-[inset_0_0_0_1px_var(--mc-text-3)] focus-visible:ring-2 focus-visible:ring-(--mc-ring) [&_svg]:size-[13px] [&_svg]:shrink-0',
      )}
      title={`Copy ${label}`}
      aria-label={`Copy ${label} ${value}`}
      onClick={click}
    >
      {value}
      <span className={shown ? 'text-(--mc-accent)' : 'text-(--mc-text-3)'}>{shown ? <Tick /> : <Copy />}</span>
      <span className="sr-only" aria-live="polite">
        {shown ? 'Copied' : ''}
      </span>
    </button>
  )
}
