import { Effect, type Fiber, FiberSet, Scope } from 'effect'

import type { CalendarEvent, EditScope } from '../shared/types'
import { fork } from './dom-effects'

/** A delete the user confirmed, held back for a moment so it can be taken back. */
export interface Waiting {
  event: CalendarEvent
  scope: EditScope
  /** Sends the delete to the account. */
  send: Effect.Effect<void>
}

export interface PendingDelete {
  /** Holds a delete for a moment. A delete that was already waiting is sent first: only the last one can be undone. */
  hold: (waiting: Waiting) => void
  /** Takes the waiting delete back. False when there was none. */
  undo: () => boolean
  /** Sends the waiting delete now, and waits for any delete already in flight, such as when the window closes. */
  flush: Effect.Effect<void>
  /** Whether an event waits to be deleted. It is not drawn, as if it were gone. */
  hides: (event: CalendarEvent) => boolean
}

/**
 * Deletes nothing at once: the account gets the delete after `delayMs`, unless the user takes it back.
 * Nothing has to be made again for an undo, so the event keeps its ID and its guests get no mail.
 */
export function createPendingDelete(delayMs: number): PendingDelete {
  /** The delete that waits, and the fiber that sends it once the time is up. */
  let held: { waiting: Waiting; timer: Fiber.Fiber<void> } | null = null
  /** Deletes whose wait ended and whose send effect has not finished yet; `flush` waits for them too. */
  const inFlight = Effect.runSync(FiberSet.make<void>().pipe(Scope.provide(Scope.makeUnsafe())))

  function take(): Waiting | null {
    const taken = held
    held = null
    taken?.timer.interruptUnsafe()
    return taken?.waiting ?? null
  }

  function sendNow(waiting: Waiting): void {
    FiberSet.addUnsafe(inFlight, fork(waiting.send))
  }

  const flush = Effect.suspend(() => {
    const taken = take()
    if (taken !== null) sendNow(taken)
    return FiberSet.awaitEmpty(inFlight)
  })

  return {
    hold(next) {
      const previous = take()
      if (previous !== null) sendNow(previous)
      // Once the time is up the delete is no longer held, so nothing can take it back while it is sent.
      const timer = fork(
        Effect.sleep(delayMs).pipe(
          Effect.andThen(
            Effect.sync(() => {
              held = null
              sendNow(next)
            }),
          ),
        ),
      )
      held = { waiting: next, timer }
    },
    undo: () => take() !== null,
    flush,
    hides(event) {
      if (!held || event.sourceId !== held.waiting.event.sourceId) return false
      const { event: gone, scope } = held.waiting
      // The days of a series share its UID; one day of it is that ID at that time.
      if (scope === 'all' && gone.uid !== undefined) return event.uid === gone.uid
      return event.id === gone.id && event.start === gone.start
    },
  }
}
