import { describe, expect, it, vi } from '@effect/vitest'
import { Effect } from 'effect'

import { ApiError, KeychainFailed, Offline, SignedOutError, StoreFailed } from '../shared/errors'
import type { CalendarEvent, EventFields } from '../shared/types'
import { createWriteQueue, withPendingWrites, type PendingWrite, type QueuedWrite } from './pending-writes'

const fields: EventFields = {
  title: 'Dentist',
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T10:00:00.000Z',
  allDay: false,
  busy: true,
}
const standup: CalendarEvent = {
  id: 'standup',
  sourceId: 'acc/cal',
  title: 'Standup',
  start: '2026-11-18T08:00:00.000Z',
  end: '2026-11-18T08:30:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
}
const create: PendingWrite = { kind: 'create', sourceId: 'acc/cal', tempId: 'pending-1', fields }
const remove: PendingWrite = {
  kind: 'delete',
  sourceId: 'acc/cal',
  id: 'standup',
  start: standup.start,
  scope: 'this',
  uid: 'standup-uid',
}

describe('withPendingWrites', () => {
  it('shows a created event, a changed one with its new values, and hides a deleted one', () => {
    const rename: PendingWrite = {
      kind: 'update',
      change: {
        sourceId: 'acc/cal',
        id: 'standup',
        previous: fields,
        fields: { ...fields, title: 'Daily' },
        scope: 'this',
      },
    }
    expect(withPendingWrites([standup], [create]).map((e) => [e.title, e.pending])).toEqual([
      ['Standup', undefined],
      ['Dentist', true],
    ])
    expect(withPendingWrites([standup], [rename])).toMatchObject([{ id: 'standup', title: 'Daily', pending: true }])
    expect(withPendingWrites([standup], [remove])).toEqual([])
  })

  it('does not offer edits or moves on an unconfirmed iCloud edit', () => {
    const event = { ...standup, sourceId: 'icloud:account/cal', scheduling: false, uid: 'standup-uid', revision: '"1"' }
    const rename: PendingWrite = {
      kind: 'update',
      icloud: { uid: event.uid },
      change: {
        sourceId: event.sourceId,
        id: event.id,
        revision: event.revision,
        previous: fields,
        fields,
        scope: 'this',
      },
    }
    expect(withPendingWrites([event], [rename])).toMatchObject([
      { pending: true, editable: false, deletable: false, movable: false },
    ])
  })
})

/** A queue kept in memory, with `perform` deciding what the account does with each write. */
function queueWith(
  perform: (write: PendingWrite, keep: (write: PendingWrite) => Effect.Effect<void>) => Effect.Effect<void, unknown>,
): {
  queue: ReturnType<typeof createWriteQueue>
  refused: string[]
} {
  let queued: QueuedWrite[] = []
  let key = 0
  const refused: string[] = []
  const queue = createWriteQueue({
    store: {
      pendingWrites: () => Effect.sync(() => queued),
      addPendingWrite: (write) =>
        Effect.sync(() => {
          key += 1
          queued = [...queued, { key, write }]
        }),
      removePendingWrite: (gone) =>
        Effect.sync(() => {
          queued = queued.filter((q) => q.key !== gone)
        }),
      replacePendingWrite: (at, write) =>
        Effect.sync(() => {
          queued = queued.map((q) => (q.key === at ? { key: at, write } : q))
        }),
    },
    perform,
    onSettled: vi.fn<() => void>(),
    onRefused: (message) => {
      refused.push(message)
    },
  })
  return { queue, refused }
}

/** An account for the queue to send to. Offline it cannot be reached; it can also refuse to create events. */
function account(options: { refusesCreates?: boolean } = {}): {
  online: boolean
  sent: string[]
  perform: (write: PendingWrite) => Effect.Effect<void, unknown>
} {
  const state = {
    online: true,
    sent: [] as string[],
    perform: (write: PendingWrite): Effect.Effect<void, unknown> =>
      Effect.suspend((): Effect.Effect<void, Offline | ApiError> => {
        if (!state.online) return Effect.fail(new Offline({ message: 'fetch failed' }))
        if (options.refusesCreates === true && write.kind === 'create') {
          return Effect.fail(new ApiError({ status: 403, message: 'Google Calendar: Forbidden (error 403)' }))
        }
        state.sent.push(write.kind)
        return Effect.void
      }),
  }
  return state
}

describe('write queue', () => {
  it.effect('keeps writes in order while there is no connection, and sends them when it is back', () =>
    Effect.gen(function* () {
      const google = account()
      google.online = false
      const { queue } = queueWith(google.perform)
      yield* queue.add(create)
      yield* queue.add(remove)
      yield* queue.drain
      expect(yield* queue.pending()).toHaveLength(2)

      google.online = true
      yield* queue.drain
      expect(google.sent).toEqual(['create', 'delete'])
      expect(yield* queue.pending()).toEqual([])
    }),
  )

  it.effect('does not send a delete that does not say which event it means', () =>
    Effect.gen(function* () {
      const { uid: _uid, ...old } = remove
      const sourceId = 'icloud:personal/calendar'
      const google = account()
      const { queue, refused } = queueWith(google.perform)
      yield* queue.add(old)
      yield* queue.add({ ...old, sourceId, icloud: { uid: 'standup-uid' } })
      yield* queue.add({ ...remove, sourceId, icloud: { uid: 'another-uid' } })
      yield* queue.drain
      expect(google.sent).toEqual([])
      expect(refused).toHaveLength(1)
      expect(yield* queue.pending()).toEqual([])
      expect(yield* queue.issues()).toMatchObject([
        { sourceId, writeIssue: 2 },
        { sourceId, writeIssue: 3 },
      ])
    }),
  )

  it.effect('lets other accounts drain past offline iCloud and retains a named failure until dismissed', () =>
    Effect.gen(function* () {
      const sourceId = 'icloud:personal/calendar'
      const icloud: PendingWrite = { ...create, sourceId, icloud: { uid: 'dentist' } }
      let failure = new Offline({ message: 'Offline' }) as Offline | ApiError
      const sent: string[] = []
      const { queue } = queueWith((write) =>
        write.icloud === undefined
          ? Effect.sync(() => {
              sent.push(write.kind)
            })
          : Effect.fail(failure),
      )
      yield* queue.add(icloud)
      yield* queue.add(remove)
      yield* queue.drain
      expect(sent).toEqual(['delete'])
      expect(yield* queue.pending()).toEqual([icloud])
      yield* queue.dismissIssue(1)
      expect(yield* queue.pending()).toEqual([icloud])
      failure = new ApiError({ status: 0, message: 'iCloud may have applied this change.' })
      yield* queue.drain
      expect(yield* queue.pending()).toEqual([])
      expect(yield* queue.issues()).toEqual([
        { writeIssue: 1, sourceId, message: '“Dentist”: iCloud may have applied this change.' },
      ])
      yield* queue.dismissIssue(1)
      expect(yield* queue.issues()).toEqual([])
    }),
  )

  it.effect('drops a write the account refuses, says why, and goes on with the next', () =>
    Effect.gen(function* () {
      const google = account({ refusesCreates: true })
      const { queue, refused } = queueWith(google.perform)
      yield* queue.add(create)
      yield* queue.add(remove)
      yield* queue.drain
      expect(refused).toEqual(['“Dentist” was not created: Google Calendar: Forbidden (error 403)'])
      expect(google.sent).toEqual(['delete'])
      expect(yield* queue.pending()).toEqual([])
    }),
  )

  it.effect('keeps the writes of an account that waits for a sign-in or a busy Google, and sends the others', () =>
    Effect.gen(function* () {
      const accounts = waitingAccounts()
      const { queue, refused } = queueWith(accounts.perform)
      yield* queue.add({ ...create, sourceId: 'out/cal' })
      yield* queue.add({ ...create, sourceId: 'busy/cal', tempId: 'pending-2' })
      yield* queue.add({ ...remove, sourceId: 'busy/cal' })
      yield* queue.add({ ...create, sourceId: 'fine/cal', tempId: 'pending-3' })
      yield* queue.drain
      expect(accounts.sent).toEqual(['fine/cal'])
      expect(refused).toEqual([])
      expect(yield* queue.pending()).toHaveLength(3)

      // Signed in again and Google answers: the writes go out in the order they were made.
      accounts.waiting.clear()
      yield* queue.drain
      expect(accounts.sent).toEqual(['fine/cal', 'out/cal', 'busy/cal', 'busy/cal'])
      expect(yield* queue.pending()).toEqual([])
    }),
  )

  it.effect('forgets the writes of an account that was removed', () =>
    Effect.gen(function* () {
      const { queue } = queueWith(() => Effect.fail(new Offline({ message: 'fetch failed' })))
      yield* queue.add({ ...create, sourceId: 'gone/cal' })
      yield* queue.add({ ...create, sourceId: 'kept/cal', tempId: 'pending-2' })
      yield* queue.add({ ...remove, sourceId: 'gone/cal' })

      yield* queue.forget('gone')

      expect(yield* queue.pending()).toEqual([{ ...create, sourceId: 'kept/cal', tempId: 'pending-2' }])
    }),
  )

  it.effect('keeps a Google write waiting on KeychainFailed or StoreFailed instead of dropping it', () =>
    Effect.gen(function* () {
      let failure: KeychainFailed | StoreFailed | null = new KeychainFailed({ message: 'Keychain locked' })
      const sent: string[] = []
      const { queue, refused } = queueWith((write) =>
        failure === null
          ? Effect.sync(() => {
              sent.push(write.kind)
            })
          : Effect.fail(failure),
      )
      yield* queue.add(create)
      yield* queue.drain
      expect(refused).toEqual([])
      expect(yield* queue.pending()).toEqual([create])

      failure = new StoreFailed({ file: 'events.db', message: 'database is locked' })
      yield* queue.drain
      expect(refused).toEqual([])
      expect(yield* queue.pending()).toEqual([create])

      failure = null
      yield* queue.drain
      expect(sent).toEqual(['create'])
      expect(yield* queue.pending()).toEqual([])
    }),
  )

  it.effect('keeps what a write settled before it was sent, so a second try sends the same', () =>
    Effect.gen(function* () {
      const google = settlingAccount()
      const { queue } = queueWith(google.perform)
      yield* queue.add(create)
      yield* queue.drain
      google.online = true
      yield* queue.drain
      expect(google.tries).toEqual([undefined, 'try 1'])
    }),
  )
})

const sourceOf = (write: PendingWrite): string => (write.kind === 'update' ? write.change.sourceId : write.sourceId)

/** Accounts by the first part of their source ID: "out" is signed out, "busy" answers 503, others take writes. */
function waitingAccounts(): {
  waiting: Set<string>
  sent: string[]
  perform: (write: PendingWrite) => Effect.Effect<void, unknown>
} {
  const state = {
    waiting: new Set(['out', 'busy']),
    sent: [] as string[],
    perform: (write: PendingWrite): Effect.Effect<void, unknown> =>
      Effect.suspend((): Effect.Effect<void, unknown> => {
        const [name = ''] = sourceOf(write).split('/')
        if (state.waiting.has(name) && name === 'out') return Effect.fail(new SignedOutError({ message: 'Signed out' }))
        if (state.waiting.has(name)) return Effect.fail(new ApiError({ status: 503, message: 'Backend Error' }))
        state.sent.push(sourceOf(write))
        return Effect.void
      }),
  }
  return state
}

/** An account that settles a write's location on the first try and keeps it, then is offline once. */
function settlingAccount(): {
  online: boolean
  tries: (string | undefined)[]
  perform: (write: PendingWrite, keep: (write: PendingWrite) => Effect.Effect<void>) => Effect.Effect<void, unknown>
} {
  const state = {
    online: false,
    tries: [] as (string | undefined)[],
    perform: (write: PendingWrite, keep: (write: PendingWrite) => Effect.Effect<void>): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const settled = write.kind === 'create' ? write.fields.location : undefined
        state.tries.push(settled)
        if (settled === undefined)
          yield* keep({
            kind: 'create',
            sourceId: 'acc/cal',
            tempId: 'pending-1',
            fields: { ...fields, location: `try ${state.tries.length}` },
          })
        if (!state.online) return yield* Effect.fail(new Offline({ message: 'fetch failed' }))
      }),
  }
  return state
}
