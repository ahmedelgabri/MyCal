import { Cause, Effect, Fiber, Match, Schema } from 'effect'

import {
  ApiError,
  KeychainFailed,
  NotSupported,
  Offline,
  SignedOutError,
  SignInExpiredError,
  StoreFailed,
} from '../shared/errors'
import { isICloudSource } from '../shared/sources'
import {
  EditScopeSchema,
  EventChangeSchema,
  EventFieldsSchema,
  type CalendarEvent,
  type EventFields,
  type SourceError,
} from '../shared/types'
import { SeriesMoveSchema } from './providers/types'
import { errorMessage } from './settle'
import { makeValueCache } from './value-cache'

const iCloudJournal = Schema.optional(
  Schema.Struct({
    uid: Schema.String,
    title: Schema.optional(Schema.String),
    attempt: Schema.optional(Schema.Struct({ digest: Schema.NullOr(Schema.String) })),
    failure: Schema.optional(Schema.String),
  }),
)

/** A change the user made that the calendar account has not confirmed yet. */
export const PendingWriteSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('create'),
    sourceId: Schema.String,
    tempId: Schema.String,
    fields: EventFieldsSchema,
    icloud: iCloudJournal,
  }),
  /** `series`: where a whole series moves to, kept on the first try. */
  Schema.Struct({
    kind: Schema.Literal('update'),
    change: EventChangeSchema,
    series: Schema.optional(SeriesMoveSchema),
    icloud: iCloudJournal,
  }),
  Schema.Struct({
    kind: Schema.Literal('delete'),
    sourceId: Schema.String,
    id: Schema.String,
    start: Schema.String,
    scope: EditScopeSchema,
    notifyGuests: Schema.optional(Schema.Boolean),
    revision: Schema.optional(Schema.String),
    /** The event's UID as MyCal held it, so its blocks know which event the user deleted. */
    uid: Schema.optional(Schema.String),
    icloud: iCloudJournal,
  }),
])
export type PendingWrite = typeof PendingWriteSchema.Type

export interface QueuedWrite {
  /** Its place in the queue. */
  key: number
  write: PendingWrite
}

/** The event a write is about, as the user knows it: its title, or what happened to it. */
function describeWrite(write: PendingWrite): string {
  return Match.value(write).pipe(
    Match.discriminatorsExhaustive('kind')({
      create: ({ fields }) => `“${fields.title}” was not created`,
      update: ({ change }) => `The change to “${change.fields.title}” was not saved`,
      delete: ({ icloud }) =>
        icloud?.title === undefined ? 'The event was not deleted' : `“${icloud.title}” was not deleted`,
    }),
  )
}

function titleOf(write: PendingWrite): string {
  return Match.value(write).pipe(
    Match.discriminatorsExhaustive('kind')({
      create: ({ fields }) => fields.title,
      update: ({ change }) => change.fields.title,
      delete: ({ icloud }) => icloud?.title ?? 'Delete event',
    }),
  )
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

/** One pending write, applied to the events; see `withPendingWrites`. */
function withPendingWrite(events: CalendarEvent[], write: PendingWrite): CalendarEvent[] {
  if (write.icloud?.failure !== undefined) return events
  return Match.value(write).pipe(
    Match.discriminatorsExhaustive('kind')({
      create: ({ sourceId, tempId, fields, icloud }) => {
        const uid = icloud?.uid
        if (uid !== undefined && events.some((event) => event.sourceId === sourceId && event.uid === uid)) return events
        return events.concat(fromFields(sourceId, tempId, fields))
      },
      update: (update) => {
        const { sourceId, id, fields } = update.change
        return events.map((event) =>
          event.sourceId === sourceId && event.id === id && sameBase(update, event)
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
                ...(update.icloud === undefined ? {} : { editable: false, deletable: false, movable: false }),
              }
            : event,
        )
      },
      delete: (deleted) =>
        events.filter(
          (event) => !(event.sourceId === deleted.sourceId && event.id === deleted.id && sameBase(deleted, event)),
        ),
    }),
  )
}

/**
 * The events as they will be once the pending writes are done: created events are there, changed ones
 * have their new values, deleted ones are gone. This is what the user sees while a write is on its way,
 * or waits for a connection.
 */
export function withPendingWrites(events: CalendarEvent[], writes: PendingWrite[]): CalendarEvent[] {
  let result = events
  for (const write of writes) result = withPendingWrite(result, write)
  return result
}

const sourceOf = (write: PendingWrite): string => (write.kind === 'update' ? write.change.sourceId : write.sourceId)
const accountOf = (write: PendingWrite): string => sourceOf(write).split('/')[0] ?? ''
const belongsToICloud = (write: PendingWrite): boolean => isICloudSource(sourceOf(write))

function sameBase(write: Exclude<PendingWrite, { kind: 'create' }>, event: CalendarEvent): boolean {
  if (write.icloud === undefined) return true
  const revision = write.kind === 'update' ? write.change.revision : write.revision
  return event.uid === write.icloud.uid && event.revision === revision && event.scheduling === false && !event.recurring
}

/** A delete that does not say which event the window showed is refused: the ID may hold another event by now. */
export const unidentified = (): ApiError =>
  new ApiError({ status: 412, message: 'MyCal cannot tell which event this was. Open it and delete it again.' })

/**
 * Whether a failed write can succeed later as it is: the account is signed out, its token was refused,
 * or Google is busy or failing for a while. Anything else is a refusal, and the change is undone.
 */
function canWait(error: unknown): boolean {
  if (
    error instanceof SignedOutError ||
    error instanceof SignInExpiredError ||
    error instanceof KeychainFailed ||
    error instanceof StoreFailed
  )
    return true
  return (
    error instanceof ApiError &&
    (error.status === 401 || error.status === 408 || error.status === 429 || error.status >= 500)
  )
}

interface QueueDeps<E> {
  /** Where the queue is kept, so it survives a restart. */
  store: {
    pendingWrites: () => Effect.Effect<QueuedWrite[], StoreFailed>
    addPendingWrite: (write: PendingWrite) => Effect.Effect<void, StoreFailed>
    removePendingWrite: (key: number) => Effect.Effect<void, StoreFailed>
    replacePendingWrite: (key: number, write: PendingWrite) => Effect.Effect<void, StoreFailed>
  }
  /**
   * Sends one write to the account. `Offline` means it never got there. `keep` stores what the write
   * settled before it went out, such as where a series moves to, so that a second try sends the same.
   */
  perform: (write: PendingWrite, keep: (write: PendingWrite) => Effect.Effect<void>) => Effect.Effect<void, E>
  /** A write left the queue, done or refused; what the window shows is out of date. */
  onSettled: () => void
  /** The account refused a write; the change is undone on screen. */
  onRefused: (message: string) => void
}

export interface WriteQueue {
  /** Keeps the write and starts sending at once. */
  add: (write: PendingWrite) => Effect.Effect<void, StoreFailed | NotSupported>
  /** Tries the writes that are waiting, in order. Run it when a connection may be back. */
  drain: Effect.Effect<void, StoreFailed>
  pending: () => Effect.Effect<PendingWrite[], StoreFailed>
  issues: () => Effect.Effect<SourceError[], StoreFailed>
  dismissIssue: (key: number) => Effect.Effect<void, StoreFailed>
  /** Drops the writes of an account that was removed: there is nothing left to send them to. */
  forget: (accountId: string) => Effect.Effect<void, StoreFailed>
}

/** What sending a write ended with: sent or refused, it leaves the queue; the others keep it. */
type Sent = 'settled' | 'offline' | 'waits' | 'recorded'

/**
 * Sends the user's changes to the account one at a time, in the order they were made. Without a
 * connection a write stays at the head of the queue and the ones behind it wait, so they arrive in order.
 * An account that is signed out or that Google cannot serve now keeps its writes; other accounts' go ahead.
 */
export function createWriteQueue<E>({ store, perform, onSettled, onRefused }: QueueDeps<E>): WriteQueue {
  const cache = makeValueCache(store.pendingWrites())
  const readQueued = cache.get
  const removeWrite = (key: number): Effect.Effect<void, StoreFailed> =>
    store.removePendingWrite(key).pipe(Effect.tap(() => cache.invalidate))
  const replaceWrite = (key: number, write: PendingWrite): Effect.Effect<void, StoreFailed> =>
    store.replacePendingWrite(key, write).pipe(Effect.tap(() => cache.invalidate))

  const send = ({ key, write }: QueuedWrite): Effect.Effect<Sent, StoreFailed> => {
    // `keep` runs in the middle of a request, which goes on only once the write is stored. A store that
    // fails then ends the request, as a throw did.
    const sent: Effect.Effect<void, E | ApiError> =
      write.kind === 'delete' && (write.uid === undefined || (write.icloud ?? write).uid !== write.uid)
        ? // Queued by a version that did not keep the UID, or that queued a journal for another event.
          Effect.fail(unidentified())
        : perform(write, (kept) => replaceWrite(key, kept).pipe(Effect.orDie))
    return sent.pipe(
      Effect.as<Sent>('settled'),
      // Whatever went wrong on the way, a throw as well, decides what happens to the write.
      Effect.catchCause((cause) => {
        const error = Cause.squash(cause)
        if (belongsToICloud(write) && write.icloud) {
          if (error instanceof Offline || canWait(error)) return Effect.succeed<Sent>('waits')
          const failure =
            error instanceof ApiError && error.status === 0
              ? `“${titleOf(write)}”: ${error.message}`
              : `${describeWrite(write)}: ${errorMessage(error)}`
          return replaceWrite(key, { ...write, icloud: { ...write.icloud, failure } }).pipe(
            Effect.tap(() => Effect.sync(onSettled)),
            Effect.as('recorded' as const),
          )
        }
        // No connection: nothing can go out now.
        if (error instanceof Offline) return Effect.succeed<Sent>('offline')
        if (canWait(error)) return Effect.succeed<Sent>('waits')
        const refusal = `${describeWrite(write)}: ${errorMessage(error)}`
        return Effect.logWarning(`Change refused: ${refusal}`).pipe(
          Effect.map((): Sent => {
            onRefused(refusal)
            return 'settled'
          }),
        )
      }),
    )
  }

  const drainOnce = Effect.gen(function* () {
    // Accounts that cannot take a write now. Their writes wait, in order, and the others go ahead.
    const waiting = new Set<string>()
    for (;;) {
      const next = (yield* readQueued).find(
        ({ write }) => write.icloud?.failure === undefined && !waiting.has(accountOf(write)),
      )
      if (!next) return
      const sent = belongsToICloud(next.write) && next.write.icloud === undefined ? 'settled' : yield* send(next)
      if (sent === 'offline') return
      if (sent === 'waits') waiting.add(accountOf(next.write))
      if (sent === 'settled') {
        yield* removeWrite(next.key)
        onSettled()
      }
    }
  }).pipe(Effect.withSpan('pendingwrites.drainOnce'))

  // One drain at a time. A drain asked for while one runs asks for another pass once the current one finishes,
  // so a newly queued write or freshly reconnected account is never stranded behind an exiting drain.
  let draining: Fiber.Fiber<void, StoreFailed> | undefined
  let rerun = false
  const drainLoop = Effect.gen(function* () {
    do {
      rerun = false
      yield* drainOnce
    } while (rerun)
  }).pipe(Effect.withSpan('pendingwrites.drainLoop'))
  const drain = Effect.gen(function* () {
    if (draining === undefined || draining.pollUnsafe() !== undefined) {
      draining = yield* Effect.forkDetach(drainLoop, { startImmediately: true })
    } else {
      rerun = true
    }
    return yield* Fiber.join(draining)
  }).pipe(Effect.withSpan('pendingwrites.drain'))

  return {
    add: (write) =>
      belongsToICloud(write) === (write.icloud !== undefined)
        ? store.addPendingWrite(write).pipe(
            Effect.tap(() => cache.invalidate),
            Effect.andThen(Effect.forkDetach(drain)),
            Effect.asVoid,
          )
        : Effect.fail(new NotSupported({ message: 'This change cannot be queued.' })),
    drain,
    pending: () =>
      readQueued.pipe(
        Effect.map((queued) =>
          queued
            .map(({ write }) => write)
            .filter((write) =>
              belongsToICloud(write) ? write.icloud !== undefined && write.icloud.failure === undefined : true,
            ),
        ),
      ),
    issues: () =>
      readQueued.pipe(
        Effect.map((queued) =>
          queued.flatMap(({ key, write }) => {
            const message = write.icloud?.failure
            return message === undefined ? [] : [{ sourceId: sourceOf(write), message, writeIssue: key }]
          }),
        ),
      ),
    dismissIssue: (key) =>
      readQueued.pipe(
        Effect.flatMap((queued) =>
          queued.some((row) => row.key === key && row.write.icloud?.failure !== undefined)
            ? removeWrite(key).pipe(Effect.tap(() => Effect.sync(onSettled)))
            : Effect.void,
        ),
      ),
    forget: (accountId) =>
      readQueued.pipe(
        Effect.flatMap((queued) =>
          Effect.forEach(
            queued.filter(({ write }) => accountOf(write) === accountId),
            ({ key }) => removeWrite(key),
            { discard: true },
          ),
        ),
      ),
  }
}
