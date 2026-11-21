import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { createNotifier } from './notifier'

const at = (hour: number, minute = 0, second = 0): number => Date.UTC(2026, 10, 18, hour, minute, second)
const standup: CalendarEvent = {
  id: 'standup',
  sourceId: 'acc/cal',
  title: 'Standup',
  start: new Date(at(10)).toISOString(),
  end: new Date(at(10, 30)).toISOString(),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  reminders: [10],
}
const NOTHING_HELD: CalendarEvent[] = []
const NEVER = new Promise<CalendarEvent | undefined>(() => {
  // An account that does not answer.
})

/** A notifier that starts at 09:40 over the events in `held`, with the calendar's answer to a re-read. */
function setup(
  reread: () => Promise<CalendarEvent | undefined>,
  muted = false,
): { held: CalendarEvent[]; shown: string[]; plan: () => Promise<void> } {
  vi.setSystemTime(at(9, 40))
  const held = [standup]
  const shown: string[] = []
  const notifier = createNotifier({
    upcoming: async () => held,
    reread,
    enabled: () => !muted,
    callMinutes: null,
    show: (reminder) => {
      shown.push(`${reminder.event.title} at ${new Date(Date.now()).toISOString().slice(11, 19)}`)
    },
  })
  return { held, shown, plan: notifier.plan }
}

/** Answers each call with the next of `answers`; the last answer stays. */
const inTurn =
  (answers: Promise<CalendarEvent[]>[]): (() => Promise<CalendarEvent[]>) =>
  async () =>
    (answers.length > 1 ? answers.shift() : answers[0]) ?? []

const until = async (time: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(time - Date.now())
}

describe('notifier', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('alerts at the exact time, once, however often it plans', async () => {
    const { shown, plan } = setup(async () => standup)
    await until(at(9, 45))
    await plan()
    await plan()
    await until(at(9, 49, 59))
    expect(shown).toEqual([])
    await until(at(9, 50))
    expect(shown).toEqual(['Standup at 09:50:00'])
    await plan()
    await until(at(10, 30))
    expect(shown).toHaveLength(1)
  })

  it('alerts on time from what it holds when the calendar does not answer', async () => {
    const { shown, plan } = setup(async () => NEVER)
    await until(at(9, 45))
    await plan()
    await until(at(9, 50))
    expect(shown).toEqual(['Standup at 09:50:00'])
  })

  it('stays quiet for an event that was moved or deleted a moment before its alert', async () => {
    const moved = setup(async () => ({ ...standup, start: new Date(at(11)).toISOString() }))
    await until(at(9, 45))
    await moved.plan()
    await until(at(9, 51))
    expect(moved.shown).toEqual([])

    const deleted = setup(async () => NOTHING_HELD.at(0))
    await until(at(9, 45))
    await deleted.plan()
    await until(at(9, 51))
    expect(deleted.shown).toEqual([])
  })

  it('drops the timer of an event that left the held events, and of a muted calendar', async () => {
    const gone = setup(async () => standup)
    await until(at(9, 45))
    await gone.plan()
    gone.held.length = 0
    await gone.plan()
    await until(at(9, 51))
    expect(gone.shown).toEqual([])

    const muted = setup(async () => standup, true)
    await until(at(9, 45))
    await muted.plan()
    await until(at(9, 51))
    expect(muted.shown).toEqual([])
  })

  it('shows an alert missed during sleep at wake, unless the event is well under way', async () => {
    const justLate = setup(async () => standup)
    vi.setSystemTime(at(10, 3))
    await justLate.plan()
    await until(at(10, 3, 5))
    expect(justLate.shown).toHaveLength(1)

    const tooLate = setup(async () => standup)
    vi.setSystemTime(at(10, 20))
    await tooLate.plan()
    await until(at(10, 21))
    expect(tooLate.shown).toEqual([])
  })

  it('keeps an alert a newer plan set when an older plan ends after it', async () => {
    vi.setSystemTime(at(9, 45))
    const older = Promise.withResolvers<CalendarEvent[]>()
    const shown: string[] = []
    const { plan } = createNotifier({
      // The older plan read the events before Standup was added, and answers last.
      upcoming: inTurn([older.promise, Promise.resolve([standup])]),
      reread: async () => standup,
      enabled: () => true,
      callMinutes: null,
      show: (reminder) => {
        shown.push(reminder.event.title)
      },
    })

    const planned = Promise.all([plan(), plan()])
    await vi.advanceTimersByTimeAsync(0)
    older.resolve([])
    await planned
    await until(at(9, 51))

    expect(shown).toEqual(['Standup'])
  })
})
