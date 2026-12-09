import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import type { JSX } from 'react'
import { flushSync } from 'react-dom'

import { run } from './dom-effects'
import { LeavingContext } from './kit/Leaving'
import { keptAtom, registry } from './registry'

interface Popup {
  id: number
  element: JSX.Element
  /** Closed, and still on the page while it animates out. */
  leaving: boolean
}

const open = keptAtom<Popup[]>([])
let lastId = 0

/** A popup that does not say it is gone, as one with nothing to animate, is taken away after this long. */
const GONE_AT_LATEST_MS = 600

const remove = (id: number): void => {
  registry.update(open, (now) => now.filter((popup) => popup.id !== id))
}

/**
 * Shows a popup; the effect ends with the value it closes with, or null when dismissed. The popup gets
 * `close`, which it calls with its result. The caller goes on at once; the popup stays on the page for the
 * moment it takes to leave.
 */
export const openPopup = <T,>(build: (close: (value: T | null) => void) => JSX.Element): Effect.Effect<T | null> =>
  Effect.callback<T | null>((resume) => {
    lastId += 1
    const id = lastId
    let closed = false
    const close = (value: T | null): void => {
      if (closed) return
      closed = true
      registry.update(open, (now) => now.map((popup) => (popup.id === id ? { ...popup, leaving: true } : popup)))
      run(Effect.sleep(GONE_AT_LATEST_MS).pipe(Effect.andThen(Effect.sync(() => remove(id)))))
      resume(Effect.succeed(value))
    }
    // Drawn at once, so the caller's next line can already find the popup.
    flushSync(() => {
      registry.update(open, (now) => [...now, { id, element: build(close), leaving: false }])
    })
    return Effect.sync(() => {
      if (!closed) {
        closed = true
        remove(id)
      }
    })
  })

/** Draws the popups that are open. The app has one of these. */
export function Popups(): JSX.Element {
  const popups = useAtomValue(open)
  return (
    <>
      {popups.map(({ id, element, leaving }) => (
        <LeavingContext
          key={id}
          value={{
            leaving,
            gone: () => {
              remove(id)
            },
          }}
        >
          {element}
        </LeavingContext>
      ))}
    </>
  )
}
