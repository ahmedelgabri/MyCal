import { cn } from 'cn'
import { Effect } from 'effect'
import { useState, type ComponentProps, type JSX, type ReactNode } from 'react'

import { useLatestRun } from '../dom-effects'
import { Button } from './Button'
import { Tick } from './icons'

/** How long a copy button says it copied, before it reads as before. */
const COPIED_MS = 1500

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
  const [shown, setShown] = useState(false)
  // A second click starts the moment again.
  const flash = useLatestRun()
  const show = (value: boolean): Effect.Effect<void> =>
    Effect.sync(() => {
      setShown(value)
    })
  return (
    <Button
      {...props}
      onClick={() => {
        // A copy that fails shows as a page error, as something unexpected should.
        void Effect.runPromise(
          copy.pipe(
            Effect.andThen(
              Effect.sync(() => {
                flash(show(true).pipe(Effect.andThen(Effect.sleep(COPIED_MS)), Effect.andThen(show(false))))
              }),
            ),
          ),
        )
      }}
    >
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
