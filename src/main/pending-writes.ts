import type { CalendarEvent, EditScope, EventChange, EventFields } from '../shared/types'
import { errorMessage } from './settle'

/** A change the user made that the calendar account has not confirmed yet. */
export type PendingWrite =
  | { kind: 'create'; sourceId: string; tempId: string; fields: EventFields }
  | { kind: 'update'; change: EventChange }
  | { kind: 'delete'; sourceId: string; id: string; start: string; scope: EditScope; notifyGuests?: boolean }

export interface QueuedWrite {
  /** Its place in the queue. */
  key: number
  write: PendingWrite
}

/** The event a write is about, as the user knows it: its title, or what happened to it. */
export function describeWrite(write: PendingWrite): string {
  if (write.kind === 'create') return `“${write.fields.title}” was not created`
  if (write.kind === 'update') return `The change to “${write.change.fields.title}” was not saved`
  return 'The event was not deleted'
}

function fromFields(sourceId: string, id: string, fields: EventFields): CalendarEvent {
  return {
    id,
    sourceId,
    title: fields.title,
    start: fields.start,
    end: fields.end,
    allDay: fields.allDay,
    busy: fields.busy,
    recurring: false,
    // It has no ID at the account yet, so it cannot be changed again until it is saved.
    editable: false,
    pending: true,
    ...(fields.location === undefined ? {} : { location: fields.location }),
    ...(fields.description === undefined ? {} : { description: fields.description }),
  }
}

/**
 * The events as they will be once the pending writes are done: created events are there, changed ones
 * have their new values, deleted ones are gone. This is what the user sees while a write is on its way,
 * or waits for a connection.
 */
export function withPendingWrites(events: CalendarEvent[], writes: PendingWrite[]): CalendarEvent[] {
  let result = events
  for (const write of writes) {
    if (write.kind === 'create') {
      result = result.concat(fromFields(write.sourceId, write.tempId, write.fields))
    } else if (write.kind === 'update') {
      const { sourceId, id, fields } = write.change
      result = result.map((event) =>
        event.sourceId === sourceId && event.id === id
          ? {
              ...event,
              title: fields.title,
              start: fields.start,
              end: fields.end,
              allDay: fields.allDay,
              busy: fields.busy,
              location: fields.location,
              description: fields.description,
              pending: true,
            }
          : event,
      )
    } else {
      result = result.filter((event) => !(event.sourceId === write.sourceId && event.id === write.id))
    }
  }
  return result
}

interface QueueDeps {
  /** Where the queue is kept, so it survives a restart. */
  store: {
    pendingWrites: () => QueuedWrite[]
    addPendingWrite: (write: PendingWrite) => void
    removePendingWrite: (key: number) => void
  }
  /** Sends one write to the account. A TypeError means it never got there. */
  perform: (write: PendingWrite) => Promise<void>
  /** A write left the queue, done or refused; what the window shows is out of date. */
  onSettled: () => void
  /** The account refused a write; the change is undone on screen. */
  onRefused: (message: string) => void
}

export interface WriteQueue {
  add: (write: PendingWrite) => void
  /** Tries the writes that are waiting, in order. Called when a connection may be back. */
  drain: () => Promise<void>
  pending: () => PendingWrite[]
}

/**
 * Sends the user's changes to the account one at a time, in the order they were made. Without a
 * connection a write stays at the head of the queue and the ones behind it wait, so they arrive in order.
 */
export function createWriteQueue({ store, perform, onSettled, onRefused }: QueueDeps): WriteQueue {
  let draining: Promise<void> | undefined

  async function drainOnce(): Promise<void> {
    for (;;) {
      const [next] = store.pendingWrites()
      if (!next) return
      try {
        // oxlint-disable-next-line no-await-in-loop -- one write at a time, in order
        await perform(next.write)
      } catch (error) {
        if (error instanceof TypeError) return
        onRefused(`${describeWrite(next.write)}: ${errorMessage(error)}`)
      }
      store.removePendingWrite(next.key)
      onSettled()
    }
  }

  const drain = async (): Promise<void> => {
    draining ??= drainOnce().finally(() => {
      draining = undefined
    })
    return draining
  }

  return {
    add(write) {
      store.addPendingWrite(write)
      void drain()
    },
    drain,
    pending: () => store.pendingWrites().map((queued) => queued.write),
  }
}
