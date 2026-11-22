import { describe, expect, it, vi } from 'vitest'

import type { CalendarEvent, EventFields } from '../shared/types'
import { ApiError, Offline, SignedOutError } from './errors'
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
const remove: PendingWrite = { kind: 'delete', sourceId: 'acc/cal', id: 'standup', start: standup.start, scope: 'this' }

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
})

/** A queue kept in memory, with `perform` deciding what the account does with each write. */
function queueWith(perform: (write: PendingWrite, keep: (write: PendingWrite) => void) => Promise<void>): {
  queue: ReturnType<typeof createWriteQueue>
  refused: string[]
} {
  let queued: QueuedWrite[] = []
  let key = 0
  const refused: string[] = []
  const queue = createWriteQueue({
    store: {
      pendingWrites: () => queued,
      addPendingWrite: (write) => {
        key += 1
        queued = [...queued, { key, write }]
      },
      removePendingWrite: (gone) => {
        queued = queued.filter((q) => q.key !== gone)
      },
      replacePendingWrite: (at, write) => {
        queued = queued.map((q) => (q.key === at ? { key: at, write } : q))
      },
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
  perform: (write: PendingWrite) => Promise<void>
} {
  const state = {
    online: true,
    sent: [] as string[],
    perform: async (write: PendingWrite): Promise<void> => {
      if (!state.online) throw new Offline({ message: 'fetch failed' })
      if (options.refusesCreates === true && write.kind === 'create') {
        throw new Error('Google Calendar: Forbidden (error 403)')
      }
      state.sent.push(write.kind)
    },
  }
  return state
}

describe('write queue', () => {
  it('keeps writes in order while there is no connection, and sends them when it is back', async () => {
    const google = account()
    google.online = false
    const { queue } = queueWith(google.perform)
    queue.add(create)
    queue.add(remove)
    await queue.drain()
    expect(queue.pending()).toHaveLength(2)

    google.online = true
    await queue.drain()
    expect(google.sent).toEqual(['create', 'delete'])
    expect(queue.pending()).toEqual([])
  })

  it('drops a write the account refuses, says why, and goes on with the next', async () => {
    const google = account({ refusesCreates: true })
    const { queue, refused } = queueWith(google.perform)
    queue.add(create)
    queue.add(remove)
    await queue.drain()
    expect(refused).toEqual(['“Dentist” was not created: Google Calendar: Forbidden (error 403)'])
    expect(google.sent).toEqual(['delete'])
    expect(queue.pending()).toEqual([])
  })

  it('keeps the writes of an account that waits for a sign-in or a busy Google, and sends the others', async () => {
    const accounts = waitingAccounts()
    const { queue, refused } = queueWith(accounts.perform)
    queue.add({ ...create, sourceId: 'out/cal' })
    queue.add({ ...create, sourceId: 'busy/cal', tempId: 'pending-2' })
    queue.add({ ...remove, sourceId: 'busy/cal' })
    queue.add({ ...create, sourceId: 'fine/cal', tempId: 'pending-3' })
    await queue.drain()
    expect(accounts.sent).toEqual(['fine/cal'])
    expect(refused).toEqual([])
    expect(queue.pending()).toHaveLength(3)

    // Signed in again and Google answers: the writes go out in the order they were made.
    accounts.waiting.clear()
    await queue.drain()
    expect(accounts.sent).toEqual(['fine/cal', 'out/cal', 'busy/cal', 'busy/cal'])
    expect(queue.pending()).toEqual([])
  })

  it('forgets the writes of an account that was removed', () => {
    const { queue } = queueWith(async () => {
      throw new Offline({ message: 'fetch failed' })
    })
    queue.add({ ...create, sourceId: 'gone/cal' })
    queue.add({ ...create, sourceId: 'kept/cal', tempId: 'pending-2' })
    queue.add({ ...remove, sourceId: 'gone/cal' })

    queue.forget('gone')

    expect(queue.pending()).toEqual([{ ...create, sourceId: 'kept/cal', tempId: 'pending-2' }])
  })

  it('keeps what a write settled before it was sent, so a second try sends the same', async () => {
    const google = settlingAccount()
    const { queue } = queueWith(google.perform)
    queue.add(create)
    await queue.drain()
    google.online = true
    await queue.drain()
    expect(google.tries).toEqual([undefined, 'try 1'])
  })
})

const sourceOf = (write: PendingWrite): string => (write.kind === 'update' ? write.change.sourceId : write.sourceId)

/** Accounts by the first part of their source ID: "out" is signed out, "busy" answers 503, others take writes. */
function waitingAccounts(): {
  waiting: Set<string>
  sent: string[]
  perform: (write: PendingWrite) => Promise<void>
} {
  const state = {
    waiting: new Set(['out', 'busy']),
    sent: [] as string[],
    perform: async (write: PendingWrite): Promise<void> => {
      const [name = ''] = sourceOf(write).split('/')
      if (state.waiting.has(name) && name === 'out') throw new SignedOutError({ message: 'Signed out' })
      if (state.waiting.has(name)) throw new ApiError({ status: 503, message: 'Backend Error' })
      state.sent.push(sourceOf(write))
    },
  }
  return state
}

/** An account that settles a write's location on the first try and keeps it, then is offline once. */
function settlingAccount(): {
  online: boolean
  tries: (string | undefined)[]
  perform: (write: PendingWrite, keep: (write: PendingWrite) => void) => Promise<void>
} {
  const state = {
    online: false,
    tries: [] as (string | undefined)[],
    perform: async (write: PendingWrite, keep: (write: PendingWrite) => void): Promise<void> => {
      const settled = write.kind === 'create' ? write.fields.location : undefined
      state.tries.push(settled)
      if (settled === undefined)
        keep({
          kind: 'create',
          sourceId: 'acc/cal',
          tempId: 'pending-1',
          fields: { ...fields, location: `try ${state.tries.length}` },
        })
      if (!state.online) throw new Offline({ message: 'fetch failed' })
    },
  }
  return state
}
