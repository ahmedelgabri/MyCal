import { Deferred, Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { createPendingDelete } from './pending-delete'

const event = (id: string, more: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({ id, sourceId: 'google:me/work', start: '2026-11-18T09:00:00.000Z', ...more }) as CalendarEvent

describe('a delete that can be taken back', () => {
  beforeEach(() => {
    // oxlint-disable-next-line vitest/no-restricted-vi-methods -- This module runs its wait on the real clock, outside a test runtime.
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reaches the account only after the wait, and hides the event until then', () => {
    const pending = createPendingDelete(5000)
    const send = vi.fn<() => void>()
    pending.hold({ event: event('a'), scope: 'this', send: Effect.sync(send) })
    expect(pending.hides(event('a'))).toBe(true)
    expect(pending.hides(event('b'))).toBe(false)
    vi.advanceTimersByTime(4999)
    expect(send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(pending.hides(event('a'))).toBe(false)
  })

  it('never reaches the account when it is taken back', () => {
    const pending = createPendingDelete(5000)
    const send = vi.fn<() => void>()
    pending.hold({ event: event('a'), scope: 'this', send: Effect.sync(send) })
    expect(pending.undo()).toBe(true)
    vi.advanceTimersByTime(10_000)
    expect(send).not.toHaveBeenCalled()
    expect(pending.hides(event('a'))).toBe(false)
    expect(pending.undo()).toBe(false)
  })

  it('sends the delete that waits when another one starts, and when asked to', async () => {
    const pending = createPendingDelete(5000)
    const first = vi.fn<() => void>()
    const second = vi.fn<() => void>()
    pending.hold({ event: event('a'), scope: 'this', send: Effect.sync(first) })
    pending.hold({ event: event('b'), scope: 'this', send: Effect.sync(second) })
    expect(first).toHaveBeenCalledTimes(1)
    await Effect.runPromise(pending.flush)
    expect(second).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10_000)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('waits in flush for a delete whose timer already fired and is still in flight', async () => {
    const pending = createPendingDelete(5000)
    const gate = Deferred.makeUnsafe<void>()
    let finished = false
    pending.hold({
      event: event('a'),
      scope: 'this',
      send: Deferred.await(gate).pipe(
        Effect.andThen(
          Effect.sync(() => {
            finished = true
          }),
        ),
      ),
    })
    vi.advanceTimersByTime(5000)
    expect(pending.hides(event('a'))).toBe(false)
    let flushed = false
    const flushing = Effect.runPromise(
      pending.flush.pipe(
        Effect.andThen(
          Effect.sync(() => {
            flushed = true
          }),
        ),
      ),
    )
    await Promise.resolve()
    expect(flushed).toBe(false)
    Deferred.doneUnsafe(gate, Effect.void)
    await flushing
    expect(finished).toBe(true)
    expect(flushed).toBe(true)
  })
})
