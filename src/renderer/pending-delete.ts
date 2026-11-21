import type { CalendarEvent, EditScope } from '../shared/types'

/** A delete the user confirmed, held back for a moment so it can be taken back. */
export interface Waiting {
  event: CalendarEvent
  scope: EditScope
  /** Sends the delete to the account. */
  send: () => Promise<unknown>
}

export interface PendingDelete {
  /** Holds a delete for a moment. A delete that was already waiting is sent first: only the last one can be undone. */
  hold: (waiting: Waiting) => void
  /** Takes the waiting delete back. False when there was none. */
  undo: () => boolean
  /** Sends the waiting delete now, such as when the window closes. */
  flush: () => Promise<void>
  /** Whether an event waits to be deleted. It is not drawn, as if it were gone. */
  hides: (event: CalendarEvent) => boolean
}

/**
 * Deletes nothing at once: the account gets the delete after `delayMs`, unless the user takes it back.
 * Nothing has to be made again for an undo, so the event keeps its ID and its guests get no mail.
 */
export function createPendingDelete(delayMs: number): PendingDelete {
  let waiting: Waiting | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function take(): Waiting | null {
    clearTimeout(timer)
    const taken = waiting
    waiting = null
    return taken
  }
  const flush = async (): Promise<void> => {
    await take()?.send()
  }

  return {
    hold(next) {
      void flush()
      waiting = next
      timer = setTimeout(() => {
        void flush()
      }, delayMs)
    },
    undo: () => take() !== null,
    flush,
    hides(event) {
      if (!waiting || event.sourceId !== waiting.event.sourceId) return false
      const { event: gone, scope } = waiting
      // The days of a series share its UID; one day of it is that ID at that time.
      if (scope === 'all' && gone.uid !== undefined) return event.uid === gone.uid
      return event.id === gone.id && event.start === gone.start
    },
  }
}
